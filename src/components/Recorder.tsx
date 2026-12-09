import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, ScreenResolution } from '../types';
import { formatTime } from '../services/audioUtils';

const RES: Record<ScreenResolution, [number, number]> = {
  '720p': [1280, 720], '1080p': [1920, 1080], '1440p': [2560, 1440], '4k': [3840, 2160],
};
const BARS = 16;
const WAVE = Array.from({ length: 56 }, (_, i) => 10 + Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.17)) * 70);

const pickMime = (list: string[]) => list.find(m => MediaRecorder.isTypeSupported(m)) ?? '';
const VIDEO_MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
const AUDIO_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];

interface Props {
  settings: AppSettings;
  onNoiseToggle?: (v: boolean) => void;
  onComplete: (fullBlob: Blob, analysisBlob: Blob, duration: string) => void;
  onActiveChange?: (active: boolean) => void;
}
type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping';

export default function Recorder({ settings, onNoiseToggle, onComplete, onActiveChange }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [noSystemAudio, setNoSystemAudio] = useState(false);

  const phaseRef = useRef<Phase>('idle');
  const res = useRef<{
    streams: MediaStream[]; ctx?: AudioContext; full?: MediaRecorder; analysis?: MediaRecorder;
    fullChunks: Blob[]; analysisChunks: Blob[]; micTrack?: MediaStreamTrack;
    raf?: number; timer?: number; startedAt: number; pausedMs: number; pauseAt: number;
  }>({ streams: [], fullChunks: [], analysisChunks: [], startedAt: 0, pausedMs: 0, pauseAt: 0 });
  const barRefs = useRef<(HTMLDivElement | null)[]>([]);

  const setP = (p: Phase) => { phaseRef.current = p; setPhase(p); onActiveChange?.(p !== 'idle'); };

  const release = useCallback(() => {
    const r = res.current;
    cancelAnimationFrame(r.raf ?? 0); clearInterval(r.timer);
    r.streams.forEach(s => s.getTracks().forEach(t => t.stop()));
    void r.ctx?.close().catch(() => {});
    res.current = { streams: [], fullChunks: [], analysisChunks: [], startedAt: 0, pausedMs: 0, pauseAt: 0 };
    barRefs.current.forEach(b => b && (b.style.height = '4px'));
  }, []);

  useEffect(() => release, [release]);   // hardware is always freed on unmount

  const elapsedSec = () => {
    const r = res.current;
    const now = phaseRef.current === 'paused' ? r.pauseAt : Date.now();
    return Math.max(0, (now - r.startedAt - r.pausedMs) / 1000);
  };

  const start = async () => {
    setError(''); setNoSystemAudio(false); setP('starting');
    const r = res.current;
    try {
      const [w, h] = RES[settings.screenResolution];
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: settings.frameRate }, cursor: 'always' } as MediaTrackConstraints,
        audio: settings.enableScreenAudio ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
      });
      r.streams.push(display);

      let mic: MediaStream | undefined;
      if (settings.enableMicAudio) {
        try {
          mic = await navigator.mediaDevices.getUserMedia({ audio: {
            ...(settings.selectedMicId !== 'default' && { deviceId: { exact: settings.selectedMicId } }),
            echoCancellation: true, autoGainControl: true, channelCount: 1,
            noiseSuppression: settings.enableNoiseCancellation,
          } });
          r.streams.push(mic); r.micTrack = mic.getAudioTracks()[0];
        } catch { setError('Microphone unavailable, recording screen audio only. মাইক্রোফোন পাওয়া যায়নি।'); }
      }

      // Web Audio mix: mic + system -> master -> (recorder destination, analyser). Not routed to speakers: no echo.
      const ctx = new AudioContext({ sampleRate: 44100 });
      r.ctx = ctx;
      const master = ctx.createGain();
      const dest = ctx.createMediaStreamDestination();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
      master.connect(dest); master.connect(analyser);
      const attach = (s: MediaStream) => { const g = ctx.createGain(); ctx.createMediaStreamSource(s).connect(g); g.connect(master); };
      if (mic) attach(mic);
      const sysTrack = display.getAudioTracks()[0];
      if (sysTrack) {
        attach(new MediaStream([sysTrack]));
        sysTrack.onended = () => setNoSystemAudio(true);
      } else if (settings.enableScreenAudio) setNoSystemAudio(true);

      const mixed = dest.stream.getAudioTracks();
      const full = new MediaRecorder(new MediaStream([...display.getVideoTracks(), ...mixed]), {
        mimeType: pickMime(VIDEO_MIMES) || undefined,
        videoBitsPerSecond: settings.screenResolution === '4k' ? 12_000_000 : 5_000_000, audioBitsPerSecond: 160_000,
      });
      const analysis = new MediaRecorder(new MediaStream(mixed), {
        mimeType: pickMime(AUDIO_MIMES) || undefined, audioBitsPerSecond: 128_000,
      });
      full.ondataavailable = e => e.data.size && r.fullChunks.push(e.data);
      analysis.ondataavailable = e => e.data.size && r.analysisChunks.push(e.data);
      r.full = full; r.analysis = analysis;

      // "Stop sharing" in the browser UI ends the meeting cleanly.
      display.getVideoTracks()[0].onended = () => { if (phaseRef.current === 'recording' || phaseRef.current === 'paused') void stop(); };

      full.start(1000); analysis.start(1000);
      r.startedAt = Date.now();
      r.timer = window.setInterval(() => setElapsed(elapsedSec()), 250);

      const freq = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        r.raf = requestAnimationFrame(draw);
        if (phaseRef.current !== 'recording') return;
        analyser.getByteFrequencyData(freq);
        const step = Math.floor(freq.length / BARS);
        barRefs.current.forEach((el, i) => {
          if (!el) return;
          let sum = 0; for (let j = 0; j < step; j++) sum += freq[i * step + j];
          el.style.height = `${Math.max(4, (sum / step / 255) * 48)}px`;
        });
      };
      draw();
      setP('recording');
    } catch (e: any) {
      release(); setP('idle');
      setError(e?.name === 'NotAllowedError' ? 'Permission denied or cancelled. অনুমতি দেওয়া হয়নি।' : `Could not start: ${e?.message ?? e}`);
    }
  };

  const togglePause = () => {
    const r = res.current;
    if (phaseRef.current === 'recording') {
      r.full?.pause(); r.analysis?.pause(); r.pauseAt = Date.now(); setP('paused');
    } else if (phaseRef.current === 'paused') {
      r.pausedMs += Date.now() - r.pauseAt; r.full?.resume(); r.analysis?.resume(); setP('recording');
    }
  };

  async function stop() {
    const r = res.current;
    if (!r.full || !r.analysis || phaseRef.current === 'stopping') return;
    const seconds = elapsedSec();
    setP('stopping');
    const finish = (rec: MediaRecorder) => new Promise<void>(ok => {
      if (rec.state === 'inactive') return ok();
      rec.onstop = () => ok(); rec.stop();
    });
    await Promise.all([finish(r.full), finish(r.analysis)]);
    const fullBlob = new Blob(r.fullChunks, { type: r.full.mimeType || 'video/webm' });
    const analysisBlob = new Blob(r.analysisChunks, { type: r.analysis.mimeType || 'audio/webm' });
    release(); setElapsed(0); setP('idle');
    onComplete(fullBlob, analysisBlob, formatTime(seconds));
  }

  const toggleNoise = async () => {
    const next = !settings.enableNoiseCancellation;
    onNoiseToggle?.(next);
    try { await res.current.micTrack?.applyConstraints({ noiseSuppression: next }); } catch { /* unsupported: setting still saved */ }
  };

  const live = phase === 'recording' || phase === 'paused';
  const chip = 'rounded-full border border-white/15 px-2.5 py-1 text-xs text-white/75';

  return (
    <section aria-label="Recorder" className="console relative overflow-hidden p-6 sm:p-8">
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 flex h-24 items-end gap-[3px] px-6 opacity-30">
        {WAVE.map((h, i) => <span key={i} className="flex-1 rounded-full bg-[#5eead4]" style={{ height: h }} />)}
      </div>
      <div className="relative">
        {!live ? (
          <div className="max-w-2xl">
            <h2 className="font-reading text-3xl font-semibold tracking-tight">Record your next meeting</h2>
            <p className="mt-2 text-[15px] text-white/70">Captures your screen, your microphone and the other speakers together. মিটিং রেকর্ড করুন, বাকিটা আমরা সামলাব।</p>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button onClick={start} disabled={phase !== 'idle'} className="gold-btn inline-flex items-center gap-2.5 rounded-xl px-6 py-3.5 text-base disabled:opacity-60">
                <span className="h-3 w-3 rounded-full bg-red-600" />
                {phase === 'idle' ? 'Start recording' : phase === 'stopping' ? 'Saving…' : 'Starting…'}
              </button>
              <span className={chip}>{settings.screenResolution}, {settings.frameRate} FPS</span>
              <span className={chip}>Microphone {settings.enableMicAudio ? 'on' : 'off'}</span>
              <span className={chip}>System audio {settings.enableScreenAudio ? 'on' : 'off'}</span>
            </div>
            <p className="mt-4 text-xs text-white/55">In the browser dialog, pick a tab or screen and tick “Share audio” so the other speakers are captured.</p>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <span className={`h-2.5 w-2.5 rounded-full ${phase === 'paused' ? 'bg-amber-400' : 'animate-pulse bg-red-500'}`} />
                {phase === 'paused' ? 'Paused' : 'Recording'}
              </div>
              <div role="timer" aria-live="off" className="mt-1 font-mono text-6xl font-semibold tabular-nums tracking-tight">{formatTime(elapsed)}</div>
              <label className="mt-3 flex items-center gap-2 text-sm text-white/75">
                <input type="checkbox" checked={settings.enableNoiseCancellation} onChange={toggleNoise} /> Noise cancellation
              </label>
            </div>
            <div className="flex flex-col items-start gap-4 sm:items-end">
              <div className="flex h-16 items-end gap-1" aria-hidden="true">
                {Array.from({ length: BARS }, (_, i) => (
                  <div key={i} ref={el => { barRefs.current[i] = el; }} className="w-2 rounded-full bg-[#5eead4] transition-[height] duration-75" style={{ height: 4 }} />
                ))}
              </div>
              <div className="flex gap-3">
                <button onClick={togglePause} className="rounded-xl border border-white/20 px-5 py-2.5 font-semibold hover:bg-white/10">{phase === 'paused' ? 'Resume' : 'Pause'}</button>
                <button onClick={stop} className="gold-btn rounded-xl px-5 py-2.5">Stop and analyze</button>
              </div>
            </div>
          </div>
        )}
        {noSystemAudio && live && (
          <p role="alert" className="mt-5 rounded-xl border border-amber-300/30 bg-amber-400/10 p-3 text-sm text-amber-100">
            System audio is not being captured. Share a browser tab or the entire screen and tick “Share audio”. সিস্টেম অডিও রেকর্ড হচ্ছে না।
          </p>
        )}
        {error && <p role="alert" className="mt-5 rounded-xl border border-red-300/30 bg-red-500/10 p-3 text-sm text-red-100">{error}</p>}
      </div>
    </section>
  );
}
