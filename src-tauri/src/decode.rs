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
use symphonia::core::formats::{FormatOptions, FormatReader, Track, TrackType};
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

/// Decoded samples, one vector per channel.
pub struct Decoded {
    pub rate: u32,
    pub channels: Vec<Vec<f32>>,
}

impl Decoded {
    fn frames(&self) -> usize {
        self.channels.first().map_or(0, Vec::len)
    }
}

fn open(path: &Path) -> Result<Box<dyn FormatReader>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let stream = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(extension) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(extension);
    }
    symphonia::default::get_probe()
        .probe(
            &hint,
            stream,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|_| "format audio non reconnu".to_owned())
}

fn audio_track(format: &dyn FormatReader) -> Result<(&Track, &AudioCodecParameters), String> {
    format
        .first_track_known_codec(TrackType::Audio)
        .and_then(|track| Some((track, track.codec_params.as_ref()?.audio()?)))
        .ok_or_else(|| "aucune piste audio".to_owned())
}

/// Runs a decoder on a file that may be damaged or made to harm: should it crash, only that
/// sound fails.
fn guarded<T>(read: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    catch_unwind(AssertUnwindSafe(read))
        .unwrap_or_else(|_| Err("le fichier audio est endommagé".into()))
}

/// Length of the whole file in seconds, from its header when it says, otherwise by decoding.
pub fn duration(path: &Path) -> Result<f64, String> {
    guarded(|| read_duration(path))
}

fn read_duration(path: &Path) -> Result<f64, String> {
    let format = open(path)?;
    let (track, codec) = audio_track(&*format)?;
    if let (Some(frames), Some(rate)) = (track.num_frames, codec.sample_rate) {
        let unheard = u64::from(track.delay.unwrap_or(0)) + u64::from(track.padding.unwrap_or(0));
        return Ok((frames + unheard) as f64 / f64::from(rate));
    }
    let decoded = decode_up_to(path, MAX_SAMPLES)?;
    Ok(decoded.frames() as f64 / f64::from(decoded.rate))
}

/// What a sound may decode to: a small file can claim far more and exhaust the memory, here or
/// once converted to the rate of the output.
const MAX_SECONDS: usize = 2 * 3600;
/// All channels together: two hours of 48 kHz stereo, 2.8 GB.
const MAX_SAMPLES: usize = MAX_SECONDS * 48_000 * 2;
const RATES: RangeInclusive<u32> = 4_000..=768_000;

pub fn decode(path: &Path) -> Result<Decoded, String> {
    guarded(|| decode_up_to(path, MAX_SAMPLES))
}

fn decode_up_to(path: &Path, max_samples: usize) -> Result<Decoded, String> {
    let mut format = open(path)?;
    let (track, codec) = audio_track(&*format)?;
    let track_id = track.id;
    // The silence encoders add stays in: the cuts saved in sets are counted with it.
    let options = AudioDecoderOptions::default().gapless(false);
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(codec, &options)
        .map_err(|_| "codec audio non pris en charge".to_owned())?;
    let mut out = Decoded {
        rate: 0,
        channels: vec![],
    };
    let mut samples: Vec<f32> = vec![];
    loop {
        let packet = match format.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            // A file cut short plays as far as it goes.
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break
            }
            Err(SymphoniaError::ResetRequired) => break,
            Err(e) => return Err(e.to_string()),
        };
        if packet.track_id != track_id {
            continue;
        }
        let buffer = match decoder.decode(&packet) {
            Ok(buffer) => buffer,
            // A damaged packet is skipped, as players do, rather than failing the whole sound.
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(e) => return Err(e.to_string()),
        };
        let count = buffer.num_planes();
        if count == 0 {
            continue;
        }
        if out.channels.is_empty() {
            out.channels = vec![Vec::new(); count];
            out.rate = buffer.spec().rate();
            if !RATES.contains(&out.rate) {
                return Err(format!("fréquence de {} Hz non prise en charge", out.rate));
            }
        }
        buffer.copy_to_vec_interleaved(&mut samples);
        append(&mut out.channels, &samples, count);
        let max_frames = MAX_SECONDS * out.rate as usize;
        if out.frames() > max_frames.min(max_samples / out.channels.len()) {
            return Err("le son est trop long (deux heures au plus)".into());
        }
    }
    if out.channels.is_empty() {
        return Err("le fichier ne contient aucun son".into());
    }
    Ok(out)
}

/// Appends interleaved `samples` of `count` channels. A file may change its channel count midway:
/// every channel still gets one sample per frame, the frame's last one when it has too few.
fn append(channels: &mut [Vec<f32>], samples: &[f32], count: usize) {
    for frame in samples.chunks_exact(count.max(1)) {
        for (i, channel) in channels.iter_mut().enumerate() {
            channel.push(frame[i.min(frame.len() - 1)]);
        }
    }
}

/// The trimmed region of a file as interleaved stereo at `rate`, for the mixer.
pub fn region(
    path: &Path,
    trim_start: f64,
    trim_end: f64,
    rate: u32,
    title: &str,
) -> Result<Vec<f32>, String> {
    let decoded = decode(path)?;
    let file_rate = f64::from(decoded.rate);
    let frames = decoded.frames();
    let start = ((trim_start.max(0.0) * file_rate) as usize).min(frames);
    let end = frames.saturating_sub((trim_end.max(0.0) * file_rate) as usize);
    if end <= start {
        return Err(format!("« {title} » est vide une fois découpé."));
    }
    let left = &decoded.channels[0][start..end];
    let right = &decoded.channels.get(1).unwrap_or(&decoded.channels[0])[start..end];
    let stereo: Vec<f32> = left.iter().zip(right).flat_map(|(l, r)| [*l, *r]).collect();
    if decoded.rate == rate {
        return Ok(stereo);
    }
    resample(&stereo, decoded.rate, rate)
}

/// Every channel mixed down to mono, for waveforms.
pub fn mono(path: &Path) -> Result<Vec<f32>, String> {
    let decoded = decode(path)?;
    let scale = 1.0 / decoded.channels.len() as f32;
    Ok((0..decoded.frames())
        .map(|i| decoded.channels.iter().map(|c| c[i]).sum::<f32>() * scale)
        .collect())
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
    fn channels_stay_the_same_length_when_their_number_changes() {
        let mut channels = vec![vec![], vec![]];
        append(&mut channels, &[0.1, 0.2, 0.3, 0.4], 2);
        append(&mut channels, &[0.5, 0.6], 1);
        append(&mut channels, &[0.7, 0.8, 0.9], 3);
        append(&mut channels, &[], 0);
        assert_eq!(channels[0], [0.1, 0.3, 0.5, 0.6, 0.7]);
        assert_eq!(channels[1], [0.2, 0.4, 0.5, 0.6, 0.8]);
    }

    #[test]
    fn sounds_too_long_to_hold_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("long.wav");
        write_wav(&path, 1.0, 44_100, 2);
        assert!(decode_up_to(&path, 88_200).is_ok());
        let error = decode_up_to(&path, 88_199).err().unwrap();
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
