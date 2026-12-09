export interface AudioChunk { blob: Blob; startTimeOffset: number }

const SAMPLE_RATE = 16000;
const BLOCK = SAMPLE_RATE / 100;          // 10 ms analysis blocks
const SILENCE_PEAK = 0.015;
const SILENCE_BLOCKS = 60;                // 0.6 s of contiguous silence

export const formatTime = (sec: number): string => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${p(h)}:${p(m)}:${p(r)}` : `${p(m)}:${p(r)}`;
};

/** "MM:SS" or "HH:MM:SS" -> seconds. Tolerates "1:02.5" and junk. */
export const timestampToSeconds = (t: string): number =>
  String(t ?? '').split(':').reverse().reduce((a, v, i) => a + (parseFloat(v) || 0) * 60 ** i, 0);

export function getMediaDurationSec(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(file.type.startsWith('video') ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    const done = (fn: () => void) => { URL.revokeObjectURL(url); el.removeAttribute('src'); fn(); };
    el.preload = 'metadata';
    el.onloadedmetadata = () => done(() =>
      Number.isFinite(el.duration) ? resolve(el.duration) : reject(new Error('Unknown duration')));
    el.onerror = () => done(() => reject(new Error('Cannot read media file')));
    el.src = url;
  });
}

async function resampleToMono16k(buf: AudioBuffer): Promise<Float32Array> {
  try {
    const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * SAMPLE_RATE)), SAMPLE_RATE);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);       // destination downmixes to mono
    src.start();
    return (await ctx.startRendering()).getChannelData(0).slice();
  } catch {
    // Pure-JS fallback: average channels + linear interpolation.
    const n = Math.floor(buf.duration * SAMPLE_RATE), ratio = buf.sampleRate / SAMPLE_RATE;
    const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pos = i * ratio, i0 = Math.floor(pos), f = pos - i0;
      let v = 0;
      for (const ch of chans) v += ch[i0] * (1 - f) + (ch[Math.min(i0 + 1, ch.length - 1)] ?? 0) * f;
      out[i] = v / chans.length;
    }
    return out;
  }
}

/** Works for audio and video files alike (decodes the audio track). */
export async function decodeToMono16k(file: Blob): Promise<Float32Array> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    return await resampleToMono16k(decoded);
  } catch {
    throw new Error('Could not decode audio. The file may have no audio track or an unsupported codec.');
  } finally { void ctx.close(); }
}

export function encodeWav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true); view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); str(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

/** Finds the silence (>= 0.6 s) closest to `target` inside [from, to]; returns its midpoint sample or null. */
function findSilenceCut(d: Float32Array, from: number, to: number, target: number): number | null {
  let run = 0, best: number | null = null;
  const end = Math.min(to, d.length - BLOCK);
  for (let s = from; s < end; s += BLOCK) {
    let peak = 0;
    for (let i = s; i < s + BLOCK; i += 4) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
    if (peak < SILENCE_PEAK) { run++; }
    else {
      if (run >= SILENCE_BLOCKS) {
        const mid = s - (run * BLOCK) / 2;
        if (best === null || Math.abs(mid - target) < Math.abs(best - target)) best = mid;
      }
      run = 0;
    }
  }
  return best === null ? null : Math.floor(best);
}

/** Splits at natural pauses so no chunk exceeds ~target+window seconds (keeps uploads small, timestamps exact). */
export async function splitAudioAtSilence(
  file: Blob, targetSec = 150, windowSec = 20,
): Promise<AudioChunk[]> {
  const data = await decodeToMono16k(file);
  const total = data.length, target = targetSec * SAMPLE_RATE, win = windowSec * SAMPLE_RATE;
  const minLen = Math.floor(target * 0.6);
  const chunks: AudioChunk[] = [];
  let start = 0;
  while (start < total) {
    let end = start + target;
    if (end + win >= total) end = total;     // avoid a tiny trailing chunk
    else end = findSilenceCut(data, Math.max(start + minLen, end - win), end + win, end) ?? end;
    chunks.push({ blob: encodeWav(data.subarray(start, end)), startTimeOffset: start / SAMPLE_RATE });
    start = end;
  }
  return chunks;
}
