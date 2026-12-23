//! Reading sound files: lengths, trimmed regions ready for the output device, and mono
//! samples for waveforms.

use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Resampler, WindowFunction};
use std::fs::File;
use std::ops::RangeInclusive;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use symphonia::core::codecs::audio::{AudioCodecParameters, AudioDecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

/// Extensions offered when adding sounds; the decoders cover them all.
pub const AUDIO_EXTENSIONS: [&str; 12] = [
    "wav", "wave", "aif", "aiff", "aifc", "mp3", "m4a", "aac", "mp4", "flac", "ogg", "oga",
];

pub fn is_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// What a sound may hold: a small file can claim far more and exhaust the memory, here or once
/// converted to the rate of the output.
const MAX_SECONDS: usize = 2 * 3600;
/// Samples kept at most: two hours of 48 kHz stereo, 2.8 GB.
const MAX_SAMPLES: usize = MAX_SECONDS * 48_000 * 2;
const RATES: RangeInclusive<u32> = 4_000..=768_000;

fn too_long() -> String {
    "le son est trop long (deux heures au plus)".into()
}

/// Runs a decoder on a file that may be damaged or made to harm: should it crash, only that
/// sound fails.
fn guarded<T>(read: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(read))
        .unwrap_or_else(|_| Err("le fichier audio est endommagé".into()))
}

/// The sound of a file, ready to be decoded.
struct Sound {
    format: Box<dyn FormatReader>,
    track_id: u32,
    codec: AudioCodecParameters,
    /// Length its header announces, in frames: missing or approximate in some formats.
    announced: Option<u64>,
}

/// How much was decoded.
struct Decoded {
    rate: u32,
    frames: usize,
}

impl Sound {
    fn open(path: &Path) -> Result<Sound, String> {
        let file = File::open(path).map_err(|e| e.to_string())?;
        let stream = MediaSourceStream::new(Box::new(file), Default::default());
        let mut hint = Hint::new();
        if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
            hint.with_extension(extension);
        }
        let format = symphonia::default::get_probe()
            .probe(
                &hint,
                stream,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|_| "format audio non reconnu")?;
        let track = format
            .first_track_known_codec(TrackType::Audio)
            .ok_or("aucune piste audio")?;
        let codec = track.codec_params.as_ref().and_then(|c| c.audio());
        let codec = codec.ok_or("aucune piste audio")?.clone();
        // Decoded as well, see `decode`.
        let silence = u64::from(track.delay.unwrap_or(0)) + u64::from(track.padding.unwrap_or(0));
        Ok(Sound {
            track_id: track.id,
            announced: track.num_frames.map(|frames| frames + silence),
            codec,
            format,
        })
    }

    /// Decodes the whole file into `sink`, a piece at a time: interleaved samples, how many
    /// channels they have and their rate.
    fn decode(
        mut self,
        max_seconds: usize,
        mut sink: impl FnMut(&[f32], usize, u32) -> Result<(), String>,
    ) -> Result<Decoded, String> {
        // The silence encoders add stays in: the cuts saved in sets are counted with it.
        let options = AudioDecoderOptions::default().gapless(false);
        let mut decoder = symphonia::default::get_codecs()
            .make_audio_decoder(&self.codec, &options)
            .map_err(|_| "codec audio non pris en charge")?;
        let mut decoded = Decoded { rate: 0, frames: 0 };
        let mut samples: Vec<f32> = vec![];
        loop {
            let packet = match self.format.next_packet() {
                Ok(Some(packet)) => packet,
                Ok(None) => break,
                // A file cut short plays as far as it goes.
                Err(SymphoniaError::IoError(e))
                    if e.kind() == std::io::ErrorKind::UnexpectedEof =>
                {
                    break
                }
                Err(SymphoniaError::ResetRequired) => break,
                Err(e) => return Err(e.to_string()),
            };
            if packet.track_id != self.track_id {
                continue;
            }
            let buffer = match decoder.decode(&packet) {
                Ok(buffer) => buffer,
                // A damaged packet is skipped, as players do, rather than failing the whole
                // sound.
                Err(SymphoniaError::DecodeError(_)) => continue,
                Err(e) => return Err(e.to_string()),
            };
            let channels = buffer.num_planes();
            if channels == 0 {
                continue;
            }
            if decoded.rate == 0 {
                decoded.rate = buffer.spec().rate();
                if !RATES.contains(&decoded.rate) {
                    let rate = decoded.rate;
                    return Err(format!("fréquence de {rate} Hz non prise en charge"));
                }
            }
            buffer.copy_to_vec_interleaved(&mut samples);
            decoded.frames += samples.len() / channels;
            if decoded.frames > max_seconds * decoded.rate as usize {
                return Err(too_long());
            }
            sink(&samples, channels, decoded.rate)?;
        }
        if decoded.rate == 0 {
            return Err("le fichier ne contient aucun son".into());
        }
        Ok(decoded)
    }
}

/// Length of the whole file in seconds, from its header when it says, otherwise by decoding.
pub fn duration(path: &Path) -> Result<f64, String> {
    guarded(|| {
        let sound = Sound::open(path)?;
        if let (Some(frames), Some(rate)) = (sound.announced, sound.codec.sample_rate) {
            return Ok(frames as f64 / f64::from(rate));
        }
        let decoded = sound.decode(MAX_SECONDS, |_, _, _| Ok(()))?;
        Ok(decoded.frames as f64 / f64::from(decoded.rate))
    })
}

/// The trimmed region of a file as interleaved stereo at `rate`, for the mixer.
pub fn region(
    path: &Path,
    trim_start: f64,
    trim_end: f64,
    rate: u32,
    title: &str,
) -> Result<Vec<f32>, String> {
    guarded(|| {
        // What the header says is cut off is not kept, so a few seconds of a long sound stay
        // small in memory. Should the sound turn out longer than announced, all of it is.
        let (stereo, file_rate) = match trimmed(path, trim_start, trim_end, false)? {
            Some(found) => found,
            None => trimmed(path, trim_start, trim_end, true)?.unwrap_or_default(),
        };
        if stereo.is_empty() {
            return Err(format!("« {title} » est vide une fois découpé."));
        }
        if file_rate == rate {
            return Ok(stereo);
        }
        resample(&stereo, file_rate, rate)
    })
}

/// The region of `region` at the file's own rate, and that rate. `None` when the region goes
/// further than what was kept, which never happens with `keep_all`.
fn trimmed(
    path: &Path,
    trim_start: f64,
    trim_end: f64,
    keep_all: bool,
) -> Result<Option<(Vec<f32>, u32)>, String> {
    let at = |seconds: f64, rate: u32| (seconds.max(0.0) * f64::from(rate)) as usize;
    let sound = Sound::open(path)?;
    let announced = sound.announced.filter(|_| !keep_all && trim_end > 0.0);
    let kept_end = |rate| match announced {
        Some(frames) => (frames as usize).saturating_sub(at(trim_end, rate)),
        None => usize::MAX,
    };
    let mut stereo: Vec<f32> = vec![];
    let mut position = 0;
    let decoded = sound.decode(MAX_SECONDS, |samples, channels, rate| {
        let (start, end) = (at(trim_start, rate), kept_end(rate));
        let frames = samples.chunks_exact(channels);
        let count = frames.len();
        let kept = start.saturating_sub(position)..end.saturating_sub(position).min(count);
        let right = 1.min(channels - 1);
        let kept = frames.take(kept.end).skip(kept.start);
        stereo.extend(kept.flat_map(|frame| [frame[0], frame[right]]));
        position += count;
        if stereo.len() > MAX_SAMPLES {
            return Err(too_long());
        }
        Ok(())
    })?;
    let end = decoded.frames.saturating_sub(at(trim_end, decoded.rate));
    if end > kept_end(decoded.rate) {
        return Ok(None);
    }
    stereo.truncate(2 * end.saturating_sub(at(trim_start, decoded.rate)));
    Ok(Some((stereo, decoded.rate)))
}

/// Every channel mixed down to mono, for waveforms.
pub fn mono(path: &Path) -> Result<Vec<f32>, String> {
    guarded(|| {
        let mut mono: Vec<f32> = vec![];
        Sound::open(path)?.decode(MAX_SECONDS, |samples, channels, _| {
            let scale = 1.0 / channels as f32;
            let frames = samples.chunks_exact(channels);
            mono.extend(frames.map(|frame| frame.iter().sum::<f32>() * scale));
            if mono.len() > MAX_SAMPLES {
                return Err(too_long());
            }
            Ok(())
        })?;
        Ok(mono)
    })
}

/// Converts interleaved stereo from one rate to another, keeping it aligned with the original.
fn resample(stereo: &[f32], from: u32, to: u32) -> Result<Vec<f32>, String> {
    let error = |e: &dyn std::fmt::Display| format!("conversion de fréquence impossible ({e})");
    let frames = stereo.len() / 2;
    let mut resampler = Fft::<f32>::new_custom(
        from as usize,
        to as usize,
        1024,
        2,
        2,
        WindowFunction::BlackmanHarris2,
        FixedSync::Input,
    )
    .map_err(|e| error(&e))?;
    let input = InterleavedSlice::new(stereo, 2, frames).map_err(|e| error(&e))?;
    let output = resampler.process_all(&input, frames, None);
    let mut out = output.map_err(|e| error(&e))?.take_data();
    out.truncate(2 * (frames as f64 * f64::from(to) / f64::from(from)).round() as usize);
    Ok(out)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn resampling_keeps_length_and_level() {
        let tone: Vec<f32> = (0..44_100)
            .map(|i| (i as f32 * 440.0 * std::f32::consts::TAU / 44_100.0).sin() * 0.5)
            .collect();
        let stereo: Vec<f32> = tone.iter().flat_map(|s| [*s, 0.0]).collect();
        let out = resample(&stereo, 44_100, 48_000).unwrap();
        assert_eq!(out.len(), 2 * 48_000);
        assert!(out.iter().skip(1).step_by(2).all(|s| *s == 0.0));
        let left: Vec<f32> = out.iter().step_by(2).copied().collect();
        let peak = left[1000..47_000].iter().fold(0f32, |m, s| m.max(s.abs()));
        assert!((peak - 0.5).abs() < 0.02, "peak {peak}");
    }

    /// A 16-bit PCM WAV of `seconds` of a 440 Hz tone, the way any editor writes one.
    pub(crate) fn write_wav(path: &Path, seconds: f64, rate: u32, channels: u16) {
        let frames = (seconds * f64::from(rate)) as u32;
        let data_len = frames * u32::from(channels) * 2;
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((36 + data_len).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(channels.to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * u32::from(channels) * 2).to_le_bytes());
        bytes.extend((channels * 2).to_le_bytes());
        bytes.extend(16u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(data_len.to_le_bytes());
        for i in 0..frames {
            let v =
                ((i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin() * 16_000.0) as i16;
            for _ in 0..channels {
                bytes.extend(v.to_le_bytes());
            }
        }
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn reads_lengths_regions_and_mono() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tone.wav");
        write_wav(&path, 2.0, 44_100, 1);
        assert!((duration(&path).unwrap() - 2.0).abs() < 1e-3);
        let stereo = region(&path, 0.5, 0.5, 48_000, "tone").unwrap();
        assert_eq!(
            stereo.len(),
            48_000 * 2,
            "one second at the output rate, interleaved"
        );
        assert_eq!(stereo[100], stereo[101], "mono is copied to both channels");
        assert_eq!(mono(&path).unwrap().len(), 88_200);
        let empty = region(&path, 1.5, 0.6, 48_000, "tone").unwrap_err();
        assert!(empty.contains("vide"), "{empty}");
        let missing = dir.path().join("absent.wav");
        assert!(duration(&missing).is_err());
    }

    #[test]
    fn cuts_keep_the_right_samples_whatever_the_header_says() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("cut.wav");
        write_wav(&path, 2.0, 48_000, 2);
        let whole = region(&path, 0.0, 0.0, 48_000, "x").unwrap();
        assert_eq!(whole.len(), 2 * 96_000);
        let cut = region(&path, 0.5, 0.25, 48_000, "x").unwrap();
        assert!(cut == whole[2 * 24_000..2 * 84_000]);
        let (kept, _) = trimmed(&path, 0.0, 1.9, false).unwrap().unwrap();
        assert!(kept.capacity() < 2 * 48_000, "the rest is not kept");

        // An MP3 without an index announces a guess: here from the size of its first frames,
        // silent ones at 128 kbit/s followed by smaller ones at 32 kbit/s.
        let path = dir.path().join("guess.mp3");
        let frame = |bitrate: u8, size: usize| {
            let mut frame = vec![0u8; size];
            frame[..4].copy_from_slice(&[0xff, 0xfb, bitrate, 0]);
            frame
        };
        let frames = [vec![frame(0x90, 417); 100], vec![frame(0x10, 104); 300]].concat();
        std::fs::write(&path, frames.concat()).unwrap();
        let whole = region(&path, 0.0, 0.0, 44_100, "x").unwrap();
        let announced = Sound::open(&path).unwrap().announced.unwrap() as usize;
        assert!(announced < whole.len() / 2, "{announced} frames");
        let cut = region(&path, 0.0, 1.0, 44_100, "x").unwrap();
        assert_eq!(cut.len(), whole.len() - 2 * 44_100);
    }

    #[test]
    fn sounds_too_long_to_hold_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.wav");
        write_wav(&path, 1.5, 44_100, 2);
        let decode = |seconds| {
            Sound::open(&path)
                .unwrap()
                .decode(seconds, |_, _, _| Ok(()))
        };
        assert_eq!(decode(2).unwrap().frames, 66_150);
        let error = decode(1).err().unwrap();
        assert!(error.contains("trop long"), "{error}");
    }

    #[test]
    fn rates_no_sound_has_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rate.wav");
        for rate in [0, 1, 3_999, 768_001, u32::MAX - 4] {
            write_wav(&path, 1.0, 44_100, 1);
            let mut bytes = std::fs::read(&path).unwrap();
            bytes[24..28].copy_from_slice(&rate.to_le_bytes());
            std::fs::write(&path, bytes).unwrap();
            assert!(region(&path, 0.0, 0.0, 48_000, "x").is_err(), "{rate} Hz");
            // Whatever the header says, reading it never takes the app down.
            let _ = duration(&path);
        }
    }

    #[test]
    fn audio_extensions_ignore_case() {
        assert!(is_audio(Path::new("a/Bip.MP3")));
        assert!(!is_audio(Path::new("a/notes.txt")));
    }
}
