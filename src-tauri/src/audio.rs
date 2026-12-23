//! Plays tiles: one voice per sounding tile, mixed in the output callback. Gains follow the
//! ramps and envelope of `soundboard_core::gain`, advanced by each audio block.

use crate::decode;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SizedSample};
use soundboard_core::gain::{self, seek, LinearRamp};
use soundboard_core::model::{PlayerSettings, SoundSet};
use soundboard_core::Uuid;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::Duration;

/// A decoded region: interleaved stereo at the output rate.
type Buffer = Arc<Vec<f32>>;

pub enum EngineEvent {
    /// The voice ended on its own: end of the sound, faded to silence, or output lost. Comes with
    /// what it was playing: freeing a long sound takes too long for the output callback.
    Finished(
        Uuid,
        #[expect(dead_code, reason = "only carried to be freed by the receiver")] Buffer,
    ),
    /// Continuous mode: the voice reached the point where the next tile should start, `lead`
    /// seconds before its end (0 = at the end). Sent at most once per voice.
    Advance(Uuid, f64),
    /// A start couldn't happen (unreadable file, empty region…).
    StartFailed(Uuid, String),
}

pub struct StartRequest {
    pub path: PathBuf,
    pub file_id: Uuid,
    pub settings: PlayerSettings,
    pub title: String,
    /// > 0 starts from silence and ramps up over this time.
    pub fade_in: f64,
    /// MIDI velocity as a gain factor, 1 for mouse and keyboard.
    pub velocity: f32,
    /// The set's crossfade when Continuous is active, to report the advance point.
    pub continuous_crossfade: Option<f64>,
    /// False for one-off regions (editor previews), which would only fill the cache.
    pub cached: bool,
}

/// A tile's sound to decode ahead of its first start.
#[derive(Clone, PartialEq)]
pub struct Preload {
    pub path: PathBuf,
    pub file_id: Uuid,
    pub trim_start: f64,
    pub trim_end: f64,
    /// Length of the whole file, in seconds.
    pub duration: f64,
}

impl Preload {
    /// Size of the decoded region.
    fn bytes(&self, rate: u32) -> usize {
        let seconds = (self.duration - self.trim_start - self.trim_end).max(0.0);
        (seconds * f64::from(rate)) as usize * 2 * size_of::<f32>()
    }
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct BufferKey {
    file_id: Uuid,
    trim_start: u64,
    trim_end: u64,
    rate: u32,
}

impl BufferKey {
    fn new(file_id: Uuid, trim_start: f64, trim_end: f64, rate: u32) -> BufferKey {
        BufferKey {
            file_id,
            trim_start: trim_start.to_bits(),
            trim_end: trim_end.to_bits(),
            rate,
        }
    }
}

/// Decoded regions kept for instant restarts, least recently used dropped first beyond the
/// budget. Voices keep their own reference, so dropping one never cuts a sound.
#[derive(Default)]
struct BufferCache {
    entries: HashMap<BufferKey, Buffer>,
    recency: VecDeque<BufferKey>,
    bytes: usize,
}

impl BufferCache {
    const BUDGET: usize = 256 * 1024 * 1024;

    fn get(&mut self, key: &BufferKey) -> Option<Buffer> {
        let buffer = self.entries.get(key)?.clone();
        self.recency.retain(|k| k != key);
        self.recency.push_back(key.clone());
        Some(buffer)
    }

    /// Returns what no longer fits, to be freed once the cache is unlocked.
    fn insert(&mut self, key: BufferKey, buffer: Buffer) -> Vec<Buffer> {
        let mut evicted = vec![];
        if self.entries.contains_key(&key) {
            return evicted;
        }
        self.bytes += buffer.len() * 4;
        self.entries.insert(key.clone(), buffer);
        self.recency.push_back(key);
        while self.bytes > Self::BUDGET && self.recency.len() > 1 {
            let oldest = self.recency.pop_front().expect("not empty");
            if let Some(dropped) = self.entries.remove(&oldest) {
                self.bytes -= dropped.len() * 4;
                evicted.push(dropped);
            }
        }
        evicted
    }
}

struct Voice {
    buffer: Buffer,
    frame: usize,
    loops: bool,
    settings: PlayerSettings,
    volume: LinearRamp,
    fade: LinearRamp,
    velocity: f32,
    paused: bool,
    stops_when_silent: bool,
    /// Seconds played since the start, across loops and seeks; drives a looping fade-in.
    played: f64,
    advance_lead: Option<f64>,
    has_advanced: bool,
    /// Gain at the end of the last block, where the next block's ramp starts.
    last_gain: f32,
}

impl Voice {
    fn frames(&self) -> usize {
        self.buffer.len() / 2
    }

    fn volume_for(settings: &PlayerSettings) -> f32 {
        if settings.muted {
            0.0
        } else {
            settings.active_volume()
        }
    }

    fn gain(&self, rate: f64) -> f32 {
        let length = self.frames() as f64 / rate;
        let position = if self.loops {
            self.played
        } else {
            self.frame as f64 / rate
        };
        let envelope = gain::envelope(
            position,
            length,
            self.settings.fade_in_time,
            self.settings.fade_out_time,
            self.loops,
        );
        gain::snapped(self.volume.value() * self.velocity * self.fade.value() * envelope)
    }
}

struct Mixer {
    voices: HashMap<Uuid, Voice>,
    master: LinearRamp,
    rate: f64,
    events: Sender<EngineEvent>,
}

impl Mixer {
    /// Mixes every voice into `out` (interleaved, `channels` per frame) and reports voices
    /// that ended or reached their advance point.
    fn render(&mut self, out: &mut [f32], channels: usize) {
        out.fill(0.0);
        let frames = out.len() / channels;
        if frames == 0 {
            return;
        }
        let rate = self.rate;
        let elapsed = frames as f64 / rate;
        let master_start = self.master.value();
        let master_end = self.master.advance(elapsed);
        let mut ended = vec![];
        for (id, voice) in self.voices.iter_mut().filter(|(_, v)| !v.paused) {
            voice.volume.advance(elapsed);
            voice.fade.advance(elapsed);
            let start_gain = voice.last_gain * master_start;
            let total = voice.frames();
            let mut finished = false;
            for (i, frame) in out.chunks_exact_mut(channels).enumerate() {
                if voice.frame >= total {
                    if voice.loops && total > 0 {
                        voice.frame = 0;
                    } else {
                        finished = true;
                        break;
                    }
                }
                // Gain moves linearly across the block, so ramps never click.
                let t = i as f32 / frames as f32;
                let g = start_gain + (voice.gain(rate) * master_end - start_gain) * t;
                let (l, r) = (
                    voice.buffer[voice.frame * 2],
                    voice.buffer[voice.frame * 2 + 1],
                );
                if channels == 1 {
                    frame[0] += (l + r) * 0.5 * g;
                } else {
                    frame[0] += l * g;
                    frame[1] += r * g;
                }
                voice.frame += 1;
                voice.played += 1.0 / rate;
            }
            voice.last_gain = voice.gain(rate);
            let length = total as f64 / rate;
            let position = voice.frame as f64 / rate;
            if let Some(lead) = voice.advance_lead {
                let reached = finished || position >= length - lead;
                if reached && !voice.has_advanced && !voice.stops_when_silent {
                    voice.has_advanced = true;
                    let _ = self.events.send(EngineEvent::Advance(*id, lead));
                }
            }
            if finished || (voice.stops_when_silent && voice.fade.is_finished()) {
                ended.push(*id);
            }
        }
        for id in ended {
            if let Some(voice) = self.voices.remove(&id) {
                let _ = self.events.send(EngineEvent::Finished(id, voice.buffer));
            }
        }
    }

    fn set_master(&mut self, gain: f32) {
        // With nothing sounding there is nothing to ramp.
        let over = if self.voices.is_empty() {
            0.0
        } else {
            LinearRamp::VOLUME_CHANGE
        };
        self.master.move_to(gain, over);
    }
}

/// Where an engine plays.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Output {
    /// Nowhere: the pre-listening engine while pre-listening is off.
    Off,
    /// The system's default output.
    System,
    /// A device by name (a virtual cable for the stream, headphones…).
    Named(String),
}

/// Names of the audio outputs, for the settings.
pub fn output_names() -> Vec<String> {
    cpal::default_host()
        .output_devices()
        .map(|devices| devices.filter_map(|d| device_name(&d)).collect())
        .unwrap_or_default()
}

/// The name the system shows and the settings remember. On Windows cpal shortens it to the kind
/// of output ("Speakers"), the same for every sound card, and keeps the full one
/// ("Speakers (Realtek Audio)") aside.
fn device_name(device: &cpal::Device) -> Option<String> {
    let description = device.description().ok()?;
    let full = description.extended().first().filter(|_| cfg!(windows));
    Some(full.map_or(description.name(), String::as_str).to_owned())
}

/// What the output thread is told: `true` when the output was changed on purpose, `false`
/// when the device went away.
type Reopen = Sender<bool>;

/// The sounds to have ready, for the thread that decodes them.
#[derive(Default)]
struct Preloads {
    wanted: Mutex<Wanted>,
    changed: Condvar,
}

#[derive(Default)]
struct Wanted {
    sounds: Arc<Vec<Preload>>,
    /// Changes with `sounds` and with the output rate.
    generation: u64,
}

impl Preloads {
    /// Lets quick changes settle: sets being browsed, a cut being dragged.
    const DELAY: Duration = Duration::from_millis(300);

    fn set(&self, sounds: Vec<Preload>) {
        let mut wanted = self.wanted.lock().expect("preloads");
        if *wanted.sounds != sounds {
            wanted.sounds = Arc::new(sounds);
            wanted.generation += 1;
            self.changed.notify_one();
        }
    }

    fn again(&self) {
        self.wanted.lock().expect("preloads").generation += 1;
        self.changed.notify_one();
    }

    /// Waits for sounds other than those of generation `done`.
    fn next(&self, done: u64) -> (Arc<Vec<Preload>>, u64) {
        let mut wanted = self.wanted.lock().expect("preloads");
        loop {
            let generation = wanted.generation;
            if generation == done {
                wanted = self.changed.wait(wanted).expect("preloads");
                continue;
            }
            let unchanged = |w: &mut Wanted| w.generation == generation;
            let settled = self
                .changed
                .wait_timeout_while(wanted, Self::DELAY, unchanged);
            wanted = settled.expect("preloads").0;
            if wanted.generation == generation {
                return (wanted.sounds.clone(), generation);
            }
        }
    }

    fn run(&self, cache: &Mutex<BufferCache>, rate: &AtomicU32) {
        let mut done = 0;
        loop {
            let (sounds, generation) = self.next(done);
            done = generation;
            // Within the budget of the cache, or the last sounds would push the first ones out.
            let mut left = BufferCache::BUDGET;
            for sound in sounds.iter() {
                if self.wanted.lock().expect("preloads").generation != generation {
                    break;
                }
                let rate = rate.load(Ordering::Relaxed);
                if sound.bytes(rate) > left {
                    continue;
                }
                let key = BufferKey::new(sound.file_id, sound.trim_start, sound.trim_end, rate);
                let ready = cache.lock().expect("cache").get(&key);
                let buffer = match ready {
                    Some(buffer) => buffer,
                    None => {
                        let (start, end) = (sound.trim_start, sound.trim_end);
                        // An unreadable sound is reported when it is played.
                        let Ok(region) = decode::region(&sound.path, start, end, rate, "") else {
                            continue;
                        };
                        let buffer = Arc::new(region);
                        let evicted = cache.lock().expect("cache").insert(key, buffer.clone());
                        drop(evicted);
                        buffer
                    }
                };
                left = left.saturating_sub(buffer.len() * size_of::<f32>());
            }
        }
    }
}

pub struct Engine {
    mixer: Arc<Mutex<Mixer>>,
    cache: Arc<Mutex<BufferCache>>,
    preloads: Arc<Preloads>,
    /// Starts waiting for their sound to be decoded; a stop before then cancels them.
    pending: Arc<Mutex<HashMap<Uuid, u64>>>,
    tokens: AtomicU64,
    rate: Arc<AtomicU32>,
    output: Arc<Mutex<Output>>,
    /// Wakes the output thread so it reopens on `output`.
    reopen: Arc<Mutex<Option<Reopen>>>,
    /// The device actually playing, or why none is, in French for the settings.
    status: Arc<Mutex<String>>,
}

impl Engine {
    /// Opens `output` on a thread that owns the stream and reopens it when the device goes
    /// away (headphones unplugged…). With `fallback`, a named output that is missing gives way
    /// to the system's; without it, nothing plays until the device is back. Events arrive on
    /// the returned receiver.
    pub fn start(output: Output, fallback: bool) -> (Engine, Receiver<EngineEvent>) {
        let (events, receiver) = mpsc::channel();
        let rate = Arc::new(AtomicU32::new(48_000));
        let mixer = Arc::new(Mutex::new(Mixer {
            voices: HashMap::new(),
            master: LinearRamp::new(1.0),
            rate: 48_000.0,
            events,
        }));
        let engine = Engine {
            mixer: mixer.clone(),
            cache: Arc::default(),
            preloads: Arc::default(),
            pending: Arc::default(),
            tokens: AtomicU64::new(0),
            rate: rate.clone(),
            output: Arc::new(Mutex::new(output)),
            reopen: Arc::default(),
            status: Arc::new(Mutex::new("Ouverture de la sortie…".into())),
        };
        let thread = OutputThread {
            mixer,
            cache: engine.cache.clone(),
            preloads: engine.preloads.clone(),
            rate: rate.clone(),
            output: engine.output.clone(),
            reopen: engine.reopen.clone(),
            status: engine.status.clone(),
            fallback,
        };
        thread::Builder::new()
            .name("audio-output".into())
            .spawn(move || thread.run())
            .expect("audio thread starts");
        let (preloads, cache) = (engine.preloads.clone(), engine.cache.clone());
        thread::Builder::new()
            .name("audio-preload".into())
            .spawn(move || preloads.run(&cache, &rate))
            .expect("preload thread starts");
        (engine, receiver)
    }

    /// Decodes these sounds in the background, first ones first, so they start at once. Replaces
    /// the previous request.
    pub fn preload(&self, sounds: Vec<Preload>) {
        self.preloads.set(sounds);
    }

    /// Moves playback to `output`. What was sounding stops: its decoded rate may not match.
    pub fn set_output(&self, output: Output) {
        {
            let mut current = self.output.lock().expect("output");
            if *current == output {
                return;
            }
            *current = output;
        }
        if let Some(reopen) = self.reopen.lock().expect("reopen").as_ref() {
            let _ = reopen.send(true);
        }
    }

    pub fn status(&self) -> String {
        self.status.lock().expect("status").clone()
    }

    pub fn start_voice(&self, id: Uuid, request: StartRequest) {
        let replaced = self.mixer.lock().expect("mixer").voices.remove(&id);
        drop(replaced);
        let rate = self.rate.load(Ordering::Relaxed);
        let (start, end) = (request.settings.trim_start, request.settings.trim_end);
        let key = BufferKey::new(request.file_id, start, end, rate);
        if request.cached {
            let ready = self.cache.lock().expect("cache").get(&key);
            if let Some(buffer) = ready {
                self.pending.lock().expect("pending").remove(&id);
                self.insert(id, &request, buffer);
                return;
            }
        }
        let token = self.tokens.fetch_add(1, Ordering::Relaxed);
        self.pending.lock().expect("pending").insert(id, token);
        let (mixer, cache, pending) =
            (self.mixer.clone(), self.cache.clone(), self.pending.clone());
        thread::spawn(move || {
            let decoded = decode::region(&request.path, start, end, rate, &request.title);
            let mut waiting = pending.lock().expect("pending");
            if waiting.get(&id) != Some(&token) {
                return;
            }
            waiting.remove(&id);
            match decoded {
                Ok(samples) => {
                    let buffer = Arc::new(samples);
                    if request.cached {
                        let evicted = cache.lock().expect("cache").insert(key, buffer.clone());
                        drop(evicted);
                    }
                    insert(&mixer, id, &request, buffer);
                }
                Err(e) => {
                    let _ = mixer
                        .lock()
                        .expect("mixer")
                        .events
                        .send(EngineEvent::StartFailed(id, e));
                }
            }
        });
    }

    fn insert(&self, id: Uuid, request: &StartRequest, buffer: Buffer) {
        insert(&self.mixer, id, request, buffer);
    }

    /// `fade == None` cuts immediately; otherwise fades to silence, then stops.
    pub fn stop(&self, id: Uuid, fade: Option<f64>) {
        self.pending.lock().expect("pending").remove(&id);
        let mut mixer = self.mixer.lock().expect("mixer");
        match fade.filter(|f| *f > 0.0) {
            None => {
                let stopped = mixer.voices.remove(&id);
                drop(mixer);
                drop(stopped);
            }
            Some(fade) => {
                if let Some(voice) = mixer.voices.get_mut(&id) {
                    voice.fade.move_to(0.0, fade);
                    voice.stops_when_silent = true;
                }
            }
        }
    }

    pub fn pause(&self, id: Uuid, paused: bool) {
        if let Some(voice) = self.mixer.lock().expect("mixer").voices.get_mut(&id) {
            voice.paused = paused;
        }
    }

    /// Applies edited settings to a sounding tile; volume changes ramp over 0.2 s. Trim and
    /// loop are fixed by the decoded region until the next start.
    pub fn update(&self, id: Uuid, settings: &PlayerSettings) {
        if let Some(voice) = self.mixer.lock().expect("mixer").voices.get_mut(&id) {
            voice
                .volume
                .move_to(Voice::volume_for(settings), LinearRamp::VOLUME_CHANGE);
            voice.settings = settings.clone();
        }
    }

    /// Seconds into the trimmed region, and the region's length, while the voice sounds.
    pub fn playback(&self, id: Uuid) -> Option<(f64, f64)> {
        let mixer = self.mixer.lock().expect("mixer");
        let voice = mixer.voices.get(&id)?;
        Some((
            voice.frame as f64 / mixer.rate,
            voice.frames() as f64 / mixer.rate,
        ))
    }

    /// Moves a sounding voice to `position` seconds into its trimmed region.
    pub fn seek(&self, id: Uuid, position: f64) {
        let mut mixer = self.mixer.lock().expect("mixer");
        let rate = mixer.rate;
        let Some(voice) = mixer.voices.get_mut(&id) else {
            return;
        };
        let length = voice.frames() as f64 / rate;
        let target = seek::target(position, length, voice.loops);
        voice.frame = (target * rate) as usize;
        if target < length - voice.advance_lead.unwrap_or(0.0) {
            voice.has_advanced = false;
        }
    }

    pub fn set_master_gain(&self, gain: f32) {
        self.mixer.lock().expect("mixer").set_master(gain);
    }
}

fn insert(mixer: &Mutex<Mixer>, id: Uuid, request: &StartRequest, buffer: Buffer) {
    let mut mixer = mixer.lock().expect("mixer");
    let rate = mixer.rate;
    let mut fade = LinearRamp::new(1.0);
    if request.fade_in > 0.0 {
        fade = LinearRamp::new(0.0);
        fade.move_to(1.0, request.fade_in);
    }
    let length = buffer.len() as f64 / 2.0 / rate;
    let mut voice = Voice {
        buffer,
        frame: 0,
        loops: request.settings.loops,
        settings: request.settings.clone(),
        volume: LinearRamp::new(Voice::volume_for(&request.settings)),
        fade,
        velocity: request.velocity,
        paused: false,
        stops_when_silent: false,
        played: 0.0,
        advance_lead: request
            .continuous_crossfade
            .map(|c| SoundSet::crossfade_lead(c, length)),
        has_advanced: false,
        last_gain: 0.0,
    };
    voice.last_gain = voice.gain(rate);
    let replaced = mixer.voices.insert(id, voice);
    // Freed without holding back the output callback.
    drop(mixer);
    drop(replaced);
}

struct OutputThread {
    mixer: Arc<Mutex<Mixer>>,
    cache: Arc<Mutex<BufferCache>>,
    preloads: Arc<Preloads>,
    rate: Arc<AtomicU32>,
    output: Arc<Mutex<Output>>,
    reopen: Arc<Mutex<Option<Reopen>>>,
    status: Arc<Mutex<String>>,
    fallback: bool,
}

impl OutputThread {
    fn run(self) {
        loop {
            let (reopen, signal) = mpsc::channel();
            // Published before reading the output, so a change in between still wakes us.
            *self.reopen.lock().expect("reopen") = Some(reopen.clone());
            let output = self.output.lock().expect("output").clone();
            if output == Output::Off {
                self.set_status("Désactivée");
                let _ = signal.recv();
                continue;
            }
            let on_purpose = match self.open(&output, reopen) {
                Ok((stream, device_rate)) => {
                    if self.rate.swap(device_rate, Ordering::Relaxed) != device_rate {
                        // Cached regions were resampled for the old rate.
                        *self.cache.lock().expect("cache") = BufferCache::default();
                        self.preloads.again();
                    }
                    let on_purpose = signal.recv().unwrap_or(false);
                    drop(stream);
                    // The device is gone with what it was playing: report those sounds as ended.
                    let mut mixer = self.mixer.lock().expect("mixer");
                    for (id, voice) in mixer.voices.drain().collect::<Vec<_>>() {
                        let _ = mixer.events.send(EngineEvent::Finished(id, voice.buffer));
                    }
                    on_purpose
                }
                Err(e) => {
                    eprintln!("audio output unavailable: {e}");
                    self.set_status(&e);
                    signal.recv_timeout(Duration::from_secs(1)).unwrap_or(false)
                }
            };
            if !on_purpose {
                thread::sleep(Duration::from_secs(1));
            }
        }
    }

    fn set_status(&self, status: &str) {
        *self.status.lock().expect("status") = status.into();
    }

    // shortcut: after falling back to the system's output, the named device is picked up again
    // only when that output is lost or the setting changes; poll for it if users ask.
    fn open(&self, output: &Output, lost: Reopen) -> Result<(cpal::Stream, u32), String> {
        let host = cpal::default_host();
        let system = || host.default_output_device().ok_or("Aucune sortie audio");
        let (device, status) = match output {
            Output::Named(name) => {
                let found = host
                    .output_devices()
                    .map_err(|e| e.to_string())?
                    .find(|d| device_name(d).as_ref() == Some(name));
                match found {
                    Some(device) => (device, name.clone()),
                    None if self.fallback => {
                        let device = system()?;
                        let status = format!(
                            "« {name} » introuvable : son sur la sortie du système ({})",
                            device_name(&device).unwrap_or_default()
                        );
                        (device, status)
                    }
                    None => {
                        return Err(format!(
                            "« {name} » introuvable : branchez-la ou choisissez une autre sortie"
                        ))
                    }
                }
            }
            _ => {
                let device = system()?;
                let status = format!(
                    "Sortie du système ({})",
                    device_name(&device).unwrap_or_default()
                );
                (device, status)
            }
        };
        let opened = open_output(&self.mixer, &device, lost)?;
        self.set_status(&status);
        Ok(opened)
    }
}

fn open_output(
    mixer: &Arc<Mutex<Mixer>>,
    device: &cpal::Device,
    lost: Reopen,
) -> Result<(cpal::Stream, u32), String> {
    let supported = device.default_output_config().map_err(|e| e.to_string())?;
    let config: cpal::StreamConfig = supported.config();
    mixer.lock().expect("mixer").rate = f64::from(config.sample_rate);
    let stream = match supported.sample_format() {
        cpal::SampleFormat::F32 => build::<f32>(device, &config, mixer.clone(), lost),
        cpal::SampleFormat::I16 => build::<i16>(device, &config, mixer.clone(), lost),
        cpal::SampleFormat::U16 => build::<u16>(device, &config, mixer.clone(), lost),
        cpal::SampleFormat::I32 => build::<i32>(device, &config, mixer.clone(), lost),
        other => return Err(format!("format de sortie {other} non pris en charge")),
    }?;
    stream.play().map_err(|e| e.to_string())?;
    Ok((stream, config.sample_rate))
}

fn build<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    mixer: Arc<Mutex<Mixer>>,
    lost: Reopen,
) -> Result<cpal::Stream, String> {
    let channels = usize::from(config.channels);
    let mut scratch: Vec<f32> = Vec::new();
    device
        .build_output_stream(
            config,
            move |out: &mut [T], _| {
                scratch.resize(out.len(), 0.0);
                mixer.lock().expect("mixer").render(&mut scratch, channels);
                for (o, s) in out.iter_mut().zip(&scratch) {
                    *o = T::from_sample(s.clamp(-1.0, 1.0));
                }
            },
            move |e| {
                eprintln!("audio output error: {e}");
                // A late block is only a click: the output is still there.
                if !matches!(e, cpal::StreamError::BufferUnderrun) {
                    let _ = lost.send(false);
                }
            },
            None,
        )
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mixer() -> (Mixer, Receiver<EngineEvent>) {
        let (events, receiver) = mpsc::channel();
        let mixer = Mixer {
            voices: HashMap::new(),
            master: LinearRamp::new(1.0),
            rate: 100.0,
            events,
        };
        (mixer, receiver)
    }

    fn request(settings: PlayerSettings, crossfade: Option<f64>) -> StartRequest {
        StartRequest {
            path: PathBuf::new(),
            file_id: Uuid::new_v4(),
            settings,
            title: String::new(),
            fade_in: 0.0,
            velocity: 1.0,
            continuous_crossfade: crossfade,
            cached: false,
        }
    }

    /// One second of constant 0.5 at 100 Hz, stereo.
    fn second() -> Buffer {
        Arc::new(vec![0.5; 200])
    }

    #[test]
    fn plays_to_the_end_then_reports_it() {
        let (mixer, events) = mixer();
        let mixer = Mutex::new(mixer);
        let id = Uuid::new_v4();
        insert(
            &mixer,
            id,
            &request(PlayerSettings::default(), None),
            second(),
        );
        let mut mixer = mixer.into_inner().unwrap();
        let mut out = vec![0.0; 120];
        mixer.render(&mut out, 2);
        assert_eq!(out[0], 0.5);
        mixer.render(&mut out, 2);
        mixer.render(&mut out, 2);
        assert!(mixer.voices.is_empty());
        assert!(matches!(events.try_recv(), Ok(EngineEvent::Finished(f, _)) if f == id));
    }

    #[test]
    fn continuous_reports_the_advance_point_once() {
        let (mixer, events) = mixer();
        let mixer = Mutex::new(mixer);
        let id = Uuid::new_v4();
        insert(
            &mixer,
            id,
            &request(PlayerSettings::default(), Some(0.3)),
            second(),
        );
        let mut mixer = mixer.into_inner().unwrap();
        // Blocks of 0.4 s.
        let mut out = vec![0.0; 80];
        mixer.render(&mut out, 2);
        assert!(events.try_recv().is_err(), "0.6 s left");
        mixer.render(&mut out, 2);
        assert!(matches!(events.try_recv(), Ok(EngineEvent::Advance(_, lead)) if lead == 0.3));
        mixer.render(&mut out, 2);
        mixer.render(&mut out, 2);
        assert!(matches!(events.try_recv(), Ok(EngineEvent::Finished(..))));
        assert!(events.try_recv().is_err(), "advance is reported once");
    }

    #[test]
    fn faded_stops_end_when_silent() {
        let (mixer, events) = mixer();
        let mixer = Mutex::new(mixer);
        let id = Uuid::new_v4();
        let looping = PlayerSettings {
            loops: true,
            ..Default::default()
        };
        insert(&mixer, id, &request(looping, None), second());
        let mut mixer = mixer.into_inner().unwrap();
        let voice = mixer.voices.get_mut(&id).unwrap();
        voice.fade.move_to(0.0, 0.5);
        voice.stops_when_silent = true;
        let mut out = vec![0.0; 120];
        for _ in 0..5 {
            mixer.render(&mut out, 2);
        }
        assert!(matches!(events.try_recv(), Ok(EngineEvent::Finished(..))));
    }

    #[test]
    fn mono_outputs_get_both_channels() {
        let (mixer, _events) = mixer();
        let mixer = Mutex::new(mixer);
        insert(
            &mixer,
            Uuid::new_v4(),
            &request(PlayerSettings::default(), None),
            second(),
        );
        let mut mixer = mixer.into_inner().unwrap();
        let mut out = vec![0.0; 10];
        mixer.render(&mut out, 1);
        assert_eq!(out[0], 0.5);
    }

    #[test]
    fn preloaded_sounds_start_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let sound = |name: &str, duration: f64| {
            let path = dir.path().join(name);
            decode::tests::write_wav(&path, 1.0, 44_100, 2);
            Preload {
                path,
                file_id: Uuid::new_v4(),
                trim_start: 0.25,
                trim_end: 0.25,
                duration,
            }
        };
        let (browsed, endless, shown) = (
            sound("browsed.wav", 1.0),
            sound("endless.wav", 7_000.0),
            sound("shown.wav", 1.0),
        );
        let (engine, _events) = Engine::start(Output::Off, false);
        engine.preload(vec![browsed.clone()]);
        engine.preload(vec![endless.clone(), shown.clone()]);
        let start = |sound: &Preload| {
            let settings = PlayerSettings {
                trim_start: sound.trim_start,
                trim_end: sound.trim_end,
                ..Default::default()
            };
            let id = Uuid::new_v4();
            let request = StartRequest {
                path: PathBuf::from("already decoded"),
                file_id: sound.file_id,
                cached: true,
                ..request(settings, None)
            };
            engine.start_voice(id, request);
            engine.playback(id).map(|(_, length)| length)
        };
        for _ in 0..100 {
            if engine.cache.lock().unwrap().entries.len() == 1 {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(start(&shown), Some(0.5), "its cut is ready");
        assert_eq!(start(&browsed), None, "replaced before it was needed");
        assert_eq!(start(&endless), None, "larger than the cache");
    }

    fn settled_status(engine: &Engine, until: impl Fn(&str) -> bool) -> String {
        for _ in 0..50 {
            let status = engine.status();
            if until(&status) {
                return status;
            }
            thread::sleep(Duration::from_millis(100));
        }
        engine.status()
    }

    /// Opens real devices: needs a sound card, so it is left out of CI.
    #[test]
    #[ignore = "needs an audio output"]
    fn opens_the_chosen_output_and_handles_missing_ones() {
        let name = output_names().into_iter().next().expect("an audio output");
        let (engine, _) = Engine::start(Output::Named(name.clone()), true);
        assert_eq!(settled_status(&engine, |s| s == name), name);

        engine.set_output(Output::Named("No such device".into()));
        let status = settled_status(&engine, |s| s.contains("introuvable"));
        assert!(status.contains("sortie du système"), "{status}");

        let (strict, _) = Engine::start(Output::Named("No such device".into()), false);
        let status = settled_status(&strict, |s| s.contains("introuvable"));
        assert!(status.contains("branchez-la"), "{status}");

        strict.set_output(Output::Off);
        assert_eq!(settled_status(&strict, |s| s == "Désactivée"), "Désactivée");
    }
}
