use std::fs::File;
use std::io::{BufReader, BufWriter, ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Resampler};
use symphonia::core::codecs::CodecParameters;
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::errors::{Error, SeekErrorKind};
use symphonia::core::formats::{FormatReader, SeekMode, SeekTo, Track};
use symphonia::core::units::{Time, TimeBase};

use super::helper::Stop;
use crate::error::{AppError, ErrorCode};
use crate::files::failed;
use crate::recordings::{self, length, sounds};

pub const RATE: usize = 16_000;
pub const MOST_GAIN: f32 = 30.0;
const TARGET: f32 = 0.05;
const SILENT: f32 = 1e-6;
const CHUNK: usize = 4096;
const HEADER: u64 = 44;
const GAP: f64 = 0.05;
const LATE_SEEK: f64 = 10.0;
const EDGE: f64 = 0.1;
const FADE: f64 = 0.02;
const PREVIEW: f64 = 20.0;
const PLACES: u32 = 8;

fn unreadable(detail: impl ToString) -> AppError {
    AppError {
        detail: Some(detail.to_string()),
        ..AppError::new(
            ErrorCode::Validation,
            "Memlet can't read the sound in this recording. The file may be damaged, or its sound format isn't supported.",
        )
    }
}

fn codecs() -> &'static CodecRegistry {
    static CODECS: OnceLock<CodecRegistry> = OnceLock::new();
    CODECS.get_or_init(|| {
        let mut all = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut all);
        all.register_audio_decoder::<symphonia_opus::OpusDecoder>();
        all
    })
}

struct Voice {
    id: u32,
    decoder: Box<dyn AudioDecoder>,
    base: TimeBase,
}

impl Voice {
    fn new(track: &Track) -> Result<Voice, AppError> {
        let Some(CodecParameters::Audio(about)) = &track.codec_params else {
            return Err(unreadable("not a sound track"));
        };
        Ok(Voice {
            id: track.id,
            decoder: codecs()
                .make_audio_decoder(about, &AudioDecoderOptions::default())
                .map_err(unreadable)?,
            base: track
                .time_base
                .ok_or_else(|| unreadable("the track has no clock"))?,
        })
    }
}

fn each_piece(
    media: &mut dyn FormatReader,
    voices: &mut [Voice],
    mut take: impl FnMut(usize, f64, usize, &[f32]) -> Result<bool, AppError>,
) -> Result<(), AppError> {
    let (mut mixed, mut mono) = (Vec::new(), Vec::new());
    let mut heard = false;
    loop {
        let packet = match media.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => return Ok(()),
            Err(Error::IoError(e)) if e.kind() == ErrorKind::UnexpectedEof => return Ok(()),
            Err(Error::IoError(e)) => return Err(AppError::file(e, "The recording")),
            Err(_) if heard => return Ok(()),
            Err(e) => return Err(unreadable(e)),
        };
        let Some(n) = voices.iter().position(|voice| voice.id == packet.track_id) else {
            continue;
        };
        let voice = &mut voices[n];
        let at = voice.base.calc_time(packet.pts).map(|t| t.as_secs_f64());
        let Ok(sound) = voice.decoder.decode(&packet) else {
            continue;
        };
        let (count, rate) = (
            sound.spec().channels().count().max(1),
            sound.spec().rate() as usize,
        );
        sound.copy_to_vec_interleaved::<f32>(&mut mixed);
        mono.clear();
        mono.extend(
            mixed
                .chunks_exact(count)
                .map(|frame| frame.iter().sum::<f32>() / count as f32),
        );
        heard = true;
        if !take(n, at.unwrap_or(0.0).max(0.0), rate, &mono)? {
            return Ok(());
        }
    }
}

struct Converter {
    rate: usize,
    resampler: Option<Fft<f32>>,
    waiting: Vec<f32>,
    fed: u64,
    made: u64,
    late: usize,
}

impl Converter {
    fn new(rate: usize) -> Result<Converter, AppError> {
        let resampler = (rate != RATE)
            .then(|| Fft::new(rate, RATE, CHUNK, 1, FixedSync::Input))
            .transpose()
            .map_err(unreadable)?;
        Ok(Converter {
            rate,
            late: resampler.as_ref().map_or(0, |r| r.output_delay()),
            resampler,
            waiting: Vec::new(),
            fed: 0,
            made: 0,
        })
    }

    fn silence_until(&mut self, at: f64) {
        let behind = at - self.fed as f64 / self.rate as f64;
        if behind > GAP {
            let missing = (behind * self.rate as f64) as usize;
            self.fed += missing as u64;
            self.waiting.resize(self.waiting.len() + missing, 0.0);
        }
    }

    fn feed(
        &mut self,
        samples: &[f32],
        mut give: impl FnMut(&[f32]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        self.fed += samples.len() as u64;
        self.waiting.extend_from_slice(samples);
        self.convert(&mut give)
    }

    fn convert(
        &mut self,
        give: &mut impl FnMut(&[f32]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        let Some(resampler) = &mut self.resampler else {
            give(&self.waiting)?;
            self.made += self.waiting.len() as u64;
            self.waiting.clear();
            return Ok(());
        };
        let mut from = 0;
        loop {
            let wanted = resampler.input_frames_next();
            let Some(chunk) = self.waiting.get(from..from + wanted) else {
                break;
            };
            let input = InterleavedSlice::new(chunk, 1, wanted).map_err(unreadable)?;
            let made = resampler
                .process(&input, None)
                .map_err(unreadable)?
                .take_data();
            let skipped = self.late.min(made.len());
            self.late -= skipped;
            let due = (self.fed * RATE as u64).div_ceil(self.rate as u64) - self.made;
            let made = &made[skipped..];
            let made = &made[..made.len().min(due as usize)];
            self.made += made.len() as u64;
            give(made)?;
            from += wanted;
        }
        self.waiting.drain(..from);
        Ok(())
    }

    fn finish(
        &mut self,
        mut give: impl FnMut(&[f32]) -> Result<(), AppError>,
    ) -> Result<(), AppError> {
        if let Some(resampler) = &self.resampler {
            let tail = resampler.input_frames_next();
            let pad = resampler.output_delay() * self.rate / RATE + tail;
            self.waiting.resize(self.waiting.len() + pad, 0.0);
        }
        self.convert(&mut give)
    }
}

fn header(samples: u64) -> [u8; HEADER as usize] {
    let bytes = (samples * 2) as u32;
    let mut head = [0; HEADER as usize];
    head[..4].copy_from_slice(b"RIFF");
    head[4..8].copy_from_slice(&(bytes + 36).to_le_bytes());
    head[8..16].copy_from_slice(b"WAVEfmt ");
    head[16..20].copy_from_slice(&16u32.to_le_bytes());
    head[20..22].copy_from_slice(&1u16.to_le_bytes());
    head[22..24].copy_from_slice(&1u16.to_le_bytes());
    head[24..28].copy_from_slice(&(RATE as u32).to_le_bytes());
    head[28..32].copy_from_slice(&(RATE as u32 * 2).to_le_bytes());
    head[32..34].copy_from_slice(&2u16.to_le_bytes());
    head[34..36].copy_from_slice(&16u16.to_le_bytes());
    head[36..40].copy_from_slice(b"data");
    head[40..44].copy_from_slice(&bytes.to_le_bytes());
    head
}

fn sample(value: f32) -> i16 {
    (value.clamp(-1.0, 1.0) * f32::from(i16::MAX)) as i16
}

fn write_wav(out: &mut impl Write, samples: &[i16]) -> std::io::Result<()> {
    out.write_all(&header(samples.len() as u64))?;
    for sample in samples {
        out.write_all(&sample.to_le_bytes())?;
    }
    out.flush()
}

fn loudness(samples: &[i16]) -> f32 {
    let sum: f64 = samples
        .iter()
        .map(|s| (f64::from(*s) / 32768.0).powi(2))
        .sum();
    (sum / samples.len().max(1) as f64).sqrt() as f32
}

fn percentile(values: &mut [f32], share: f32) -> f32 {
    values.sort_by(f32::total_cmp);
    let last = values.len().saturating_sub(1);
    values
        .get((last as f32 * share).round() as usize)
        .copied()
        .unwrap_or(0.0)
}

fn gain_for(level: f32) -> f32 {
    if level <= SILENT {
        return 1.0;
    }
    (TARGET / level).clamp(1.0, MOST_GAIN)
}

struct Writer {
    path: PathBuf,
    out: BufWriter<File>,
    converter: Option<Converter>,
    samples: u64,
    second: Vec<i16>,
    levels: Vec<f32>,
}

impl Writer {
    fn new(path: &Path) -> Result<Writer, AppError> {
        let mut out = BufWriter::with_capacity(1 << 18, File::create(path).map_err(failed(path))?);
        out.write_all(&header(0)).map_err(failed(path))?;
        Ok(Writer {
            path: path.into(),
            out,
            converter: None,
            samples: 0,
            second: Vec::with_capacity(RATE),
            levels: Vec::new(),
        })
    }

    fn put(&mut self, made: &[f32]) -> Result<(), AppError> {
        for value in made {
            let value = sample(*value);
            self.out
                .write_all(&value.to_le_bytes())
                .map_err(failed(&self.path))?;
            self.second.push(value);
            if self.second.len() == RATE {
                self.levels.push(loudness(&self.second));
                self.second.clear();
            }
        }
        self.samples += made.len() as u64;
        Ok(())
    }

    fn take(&mut self, at: f64, rate: usize, samples: &[f32]) -> Result<(), AppError> {
        let mut converter = match self.converter.take() {
            Some(converter) if converter.rate == rate => converter,
            Some(mut old) => {
                old.finish(|made| self.put(made))?;
                let mut new = Converter::new(rate)?;
                new.fed = self.samples * rate as u64 / RATE as u64;
                new.made = self.samples;
                new
            }
            None => Converter::new(rate)?,
        };
        converter.silence_until(at);
        converter.feed(samples, |made| self.put(made))?;
        self.converter = Some(converter);
        Ok(())
    }

    fn finish(mut self) -> Result<Wav, AppError> {
        if let Some(mut converter) = self.converter.take() {
            converter.finish(|made| self.put(made))?;
        }
        if self.levels.is_empty() {
            self.levels.push(loudness(&self.second));
        }
        let gain = gain_for(percentile(&mut self.levels, 0.9));
        let head = header(self.samples);
        let end = |out: &mut BufWriter<File>| {
            out.seek(SeekFrom::Start(0))?;
            out.write_all(&head)?;
            out.flush()
        };
        end(&mut self.out).map_err(failed(&self.path))?;
        Ok(Wav {
            path: self.path,
            samples: self.samples,
            gain,
        })
    }
}

pub struct Wav {
    path: PathBuf,
    samples: u64,
    gain: f32,
}

impl Wav {
    pub fn open(path: &Path) -> Result<Wav, AppError> {
        let long = path.metadata().map_err(failed(path))?.len();
        Ok(Wav {
            path: path.into(),
            samples: long.saturating_sub(HEADER) / 2,
            gain: 1.0,
        })
    }

    pub fn seconds(&self) -> f64 {
        self.samples as f64 / RATE as f64
    }

    pub fn gain(&self) -> f32 {
        self.gain
    }

    pub fn read(&self, from: f64, to: f64) -> Result<Vec<i16>, AppError> {
        let place = |at: f64| ((at.max(0.0) * RATE as f64) as u64).min(self.samples);
        let (from, to) = (place(from), place(to));
        let read = || {
            let mut file = BufReader::new(File::open(&self.path)?);
            file.seek(SeekFrom::Start(HEADER + from * 2))?;
            let mut bytes = vec![0; (to.saturating_sub(from) * 2) as usize];
            file.read_exact(&mut bytes)?;
            Ok(bytes)
        };
        let bytes: Vec<u8> = read().map_err(failed(&self.path))?;
        Ok(bytes
            .as_chunks()
            .0
            .iter()
            .map(|pair| i16::from_le_bytes(*pair))
            .collect())
    }

    pub fn window(&self, from: f64, to: f64, path: &Path) -> Result<(), AppError> {
        let louder: Vec<i16> = self
            .read(from, to)?
            .into_iter()
            .map(|s| sample(f32::from(s) / 32768.0 * self.gain))
            .collect();
        File::create(path)
            .and_then(|file| write_wav(&mut BufWriter::new(file), &louder))
            .map_err(failed(path))
    }

    pub fn level(&self, from: f64, to: f64) -> Result<f32, AppError> {
        let samples = self.read(from, to.max(from + 0.1))?;
        let mut parts: Vec<f32> = samples.chunks(RATE / 10).map(loudness).collect();
        Ok(20.0 * percentile(&mut parts, 0.8).max(SILENT).log10())
    }
}

pub fn extract(
    recording: &Path,
    wanted: &[(usize, &Path)],
    stop: &Stop,
    progress: &mut dyn FnMut(f64, Option<f64>),
) -> Result<Vec<Wav>, AppError> {
    let mut media = recordings::open(recording)?;
    let tracks = sounds(&*media);
    let picked: Vec<&Track> = wanted
        .iter()
        .map(|(n, _)| tracks.get(*n).ok_or_else(|| unreadable("no such track")))
        .collect::<Result<_, _>>()?;
    let total = picked.first().and_then(|track| length(&*media, track));
    let mut voices: Vec<Voice> = picked
        .iter()
        .map(|t| Voice::new(t))
        .collect::<Result<_, _>>()?;
    let mut writers: Vec<Writer> = wanted
        .iter()
        .map(|(_, path)| Writer::new(path))
        .collect::<Result<_, _>>()?;
    let mut told = 0.0;
    each_piece(&mut *media, &mut voices, |n, at, rate, samples| {
        stop.check()?;
        if at >= told + 5.0 || told == 0.0 {
            told = at.max(0.1);
            progress(at, total);
        }
        writers[n].take(at, rate, samples)?;
        Ok(true)
    })?;
    let made: Vec<Wav> = writers
        .into_iter()
        .map(Writer::finish)
        .collect::<Result<_, _>>()?;
    let longest = made.iter().map(Wav::seconds).fold(0.0, f64::max);
    if longest <= 0.0 {
        return Err(unreadable("no sound was found"));
    }
    progress(longest, Some(longest));
    Ok(made)
}

fn piece(recording: &Path, track: usize, from: f64, long: f64) -> Result<Vec<f32>, AppError> {
    let mut media = recordings::open(recording)?;
    let tracks = sounds(&*media);
    let track = tracks
        .get(track)
        .ok_or_else(|| unreadable("no such track"))?;
    let begin = (from - EDGE).max(0.0);
    let sought = (begin - LATE_SEEK).max(0.0);
    if let Some(time) = Time::try_from_secs_f64(sought) {
        let to = SeekTo::Time {
            time,
            track_id: Some(track.id),
        };
        match media.seek(SeekMode::Accurate, to) {
            Err(Error::SeekError(SeekErrorKind::OutOfRange)) => return Ok(Vec::new()),
            Err(e) if sought > 0.0 => return Err(unreadable(e)),
            _ => {}
        }
    }
    let mut voices = [Voice::new(track)?];
    let (mut read, mut rate, mut starts): (Vec<f32>, usize, Vec<f64>) = (Vec::new(), 0, Vec::new());
    each_piece(&mut *media, &mut voices, |_, at, now, samples| {
        if starts.is_empty() {
            rate = now;
        }
        let start = |read: &[f32]| at - read.len() as f64 / rate as f64;
        let behind = start(&read) - starts.last().copied().unwrap_or(at);
        if behind > GAP {
            read.resize(read.len() + (behind * rate as f64) as usize, 0.0);
        }
        starts.push(start(&read));
        read.extend_from_slice(samples);
        Ok(now == rate && at < from + long + EDGE)
    })?;
    if starts.is_empty() {
        return Ok(Vec::new());
    }
    starts.sort_by(f64::total_cmp);
    let early = ((begin - starts[starts.len() / 2]) * rate as f64).round() as i64;
    if early > 0 {
        read.drain(..(early as usize).min(read.len()));
    } else {
        read.splice(..0, vec![0.0; early.unsigned_abs() as usize]);
    }
    let mut made = Vec::new();
    let mut give = |more: &[f32]| {
        made.extend_from_slice(more);
        Ok(())
    };
    let mut converter = Converter::new(rate)?;
    converter.feed(&read, &mut give)?;
    converter.finish(give)?;
    let place = |at: f64| (at * RATE as f64).round() as usize;
    made.drain(..place(from - begin).min(made.len()));
    made.truncate(place(from + long) - place(from));
    Ok(made)
}

pub type Part = (usize, f32, Vec<(f64, f64)>);

pub fn mix(recording: &Path, parts: &[Part], from: f64, to: f64) -> Result<Vec<u8>, AppError> {
    let mut mixed: Vec<f32> = Vec::new();
    for (track, gain, times) in parts {
        let wanted = times
            .iter()
            .filter(|(start, end)| *start < to && *end > from);
        let wanted: Vec<_> = wanted.collect();
        if wanted.is_empty() {
            continue;
        }
        let heard = piece(recording, *track, from, to - from)?;
        mixed.resize(mixed.len().max(heard.len()), 0.0);
        for (n, (sum, value)) in mixed.iter_mut().zip(heard).enumerate() {
            let at = from + n as f64 / RATE as f64;
            let inside = |(start, end): &&(f64, f64)| {
                let start = if *start <= from {
                    1.0
                } else {
                    (at - start) / FADE
                };
                let end = if *end >= to { 1.0 } else { (end - at) / FADE };
                start.min(end).clamp(0.0, 1.0)
            };
            let open = wanted.iter().map(inside).fold(0.0, f64::max);
            *sum += value * gain * open as f32;
        }
    }
    let made: Vec<i16> = mixed.into_iter().map(sample).collect();
    let mut wav = Vec::with_capacity(made.len() * 2 + HEADER as usize);
    write_wav(&mut wav, &made)?;
    Ok(wav)
}

pub fn seconds(recording: &Path, track: usize) -> Result<Option<f64>, AppError> {
    let media = recordings::open(recording)?;
    let tracks = sounds(&*media);
    let track = tracks
        .get(track)
        .ok_or_else(|| unreadable("no such track"))?;
    Ok(length(&*media, track))
}

fn loudest(recording: &Path, track: usize) -> Result<(f32, Vec<i16>), AppError> {
    let media = recordings::open(recording)?;
    let tracks = sounds(&*media);
    let about = tracks
        .get(track)
        .ok_or_else(|| unreadable("no such track"))?;
    let long = length(&*media, about).unwrap_or(PREVIEW);
    let places = if long > PREVIEW * 1.5 { PLACES } else { 1 };
    let mut best = (0.0, Vec::new());
    for n in 0..places {
        let from = (long - PREVIEW).max(0.0) * f64::from(n) / f64::from(places.max(2) - 1);
        let Ok(found) = piece(recording, track, from, PREVIEW) else {
            continue;
        };
        let found: Vec<i16> = found.into_iter().map(sample).collect();
        let level = loudness(&found);
        if best.1.is_empty() || level > best.0 {
            best = (level, found);
        }
    }
    if best.1.is_empty() {
        return Err(unreadable("no sound was found"));
    }
    Ok(best)
}

pub fn gain_of(recording: &Path, track: usize) -> Result<f32, AppError> {
    Ok(gain_for(loudest(recording, track)?.0))
}

pub fn preview(recording: &Path, track: usize) -> Result<Vec<u8>, AppError> {
    let (level, found) = loudest(recording, track)?;
    let gain = gain_for(level);
    let louder: Vec<i16> = found
        .into_iter()
        .map(|s| sample(f32::from(s) / 32768.0 * gain))
        .collect();
    let mut wav = Vec::with_capacity(louder.len() * 2 + HEADER as usize);
    write_wav(&mut wav, &louder)?;
    Ok(wav)
}
