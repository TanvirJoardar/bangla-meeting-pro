import { useEffect, useRef, useState } from 'react';
import { AppSettings, DEFAULT_SETTINGS, MeetingRecord, ScreenResolution, FrameRate } from '../types';
import AIProviderSettings from './AIProviderSettings';
import { Switch } from './ui';
import { ACCENTS, setTheme, useTheme, type Accent, type Mode } from '../services/theme';
import ConfirmModal from './ConfirmModal';
import ImportSuccessModal from './ImportSuccessModal';
import { exportAllMedia, importAllMedia } from '../services/db';
import { downloadBlob } from '../services/download';

interface Props {
  settings: AppSettings; onChange: (s: AppSettings) => void; records: MeetingRecord[];
  onRestore: (merged: MeetingRecord[]) => void; onClearAll: () => Promise<void> | void;
}
const card = 'space-y-4 card p-6';
const field = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm';

export default function Settings({ settings, onChange, records, onRestore, onClearAll }: Props) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const theme = useTheme();
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [restored, setRestored] = useState<{ added: number; skipped: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => onChange({ ...settings, [k]: v });

  useEffect(() => {
    navigator.mediaDevices?.enumerateDevices().then(d => setMics(d.filter(x => x.kind === 'audioinput'))).catch(() => {});
  }, []);

  const backup = async () => {
    setBusy('Preparing backup…'); setMsg('');
    try {
      const media = await exportAllMedia(records.map(r => r.id));
      downloadBlob(new Blob([JSON.stringify({ version: '1.0', exportedAt: new Date().toISOString(), history: records, media })], { type: 'application/json' }),
        `meeting-archive-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e: any) { setMsg(`Backup failed: ${e.message}`); } finally { setBusy(''); }
  };

  const restore = async (f?: File) => {
    if (!f) return;
    setBusy('Restoring…'); setMsg('');
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.history) || typeof data.media !== 'object') throw new Error('Not a valid archive file');
      const have = new Set(records.map(r => r.id));
      const fresh = (data.history as MeetingRecord[]).filter(r => r?.id && !have.has(r.id));
      const media = Object.fromEntries(Object.entries(data.media ?? {}).filter(([id]) => fresh.some(r => r.id === id)));
      await importAllMedia(media as any);
      onRestore([...fresh, ...records].sort((a, b) => (b.createdAt ?? Number(b.id)) - (a.createdAt ?? Number(a.id))));
      setRestored({ added: fresh.length, skipped: data.history.length - fresh.length });
    } catch (e: any) { setMsg(`Restore failed: ${e.message}`); } finally { setBusy(''); if (file.current) file.current.value = ''; }
  };

  const Toggle = ({ k, label }: { k: 'enableMicAudio' | 'enableScreenAudio' | 'enableNoiseCancellation'; label: string }) => (
    <div className="flex items-center justify-between text-sm font-medium"><span>{label}</span>
      <Switch checked={settings[k]} onChange={v => set(k, v)} label={label} /></div>
  );

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <section className={card}>
        <h2 className="text-lg font-bold">Appearance · চেহারা</h2>
        <div role="radiogroup" aria-label="Theme" className="inline-flex rounded-xl border p-1">
          {(['light', 'dark', 'system'] as Mode[]).map(m => (
            <button key={m} role="radio" aria-checked={theme.mode === m} onClick={() => setTheme({ mode: m })}
              className={`rounded-lg px-4 py-1.5 text-sm font-semibold capitalize ${theme.mode === m ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{m}</button>
          ))}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Accent color</p>
          <div className="flex gap-3" role="radiogroup" aria-label="Accent color">
            {(Object.keys(ACCENTS) as Accent[]).map(a => (
              <button key={a} role="radio" aria-checked={theme.accent === a} aria-label={a} title={a} onClick={() => setTheme({ accent: a })}
                className={`h-8 w-8 rounded-full ring-offset-2 ring-offset-[var(--surface)] ${theme.accent === a ? 'ring-2 ring-[var(--text)]' : ''}`} style={{ background: ACCENTS[a] }} />
            ))}
          </div>
        </div>
      </section>

      <AIProviderSettings />

      <section className={card}>
        <h2 className="text-lg font-bold">Audio & Screen · অডিও ও স্ক্রিন</h2>
        <label className="block text-sm font-medium">Microphone
          <select className={field} value={settings.selectedMicId} onChange={e => set('selectedMicId', e.target.value)}>
            <option value="default">System default</option>
            {mics.filter(m => m.deviceId && m.deviceId !== 'default').map(m => <option key={m.deviceId} value={m.deviceId}>{m.label || `Microphone ${m.deviceId.slice(0, 6)}`}</option>)}
          </select>
        </label>
        <Toggle k="enableMicAudio" label="Record microphone" />
        <Toggle k="enableScreenAudio" label="Capture screen/system audio" />
        <Toggle k="enableNoiseCancellation" label="Smart noise cancellation" />
        <div className="grid grid-cols-2 gap-4">
          <label className="text-sm font-medium">Resolution
            <select className={field} value={settings.screenResolution} onChange={e => set('screenResolution', e.target.value as ScreenResolution)}>
              {['720p', '1080p', '1440p', '4k'].map(r => <option key={r}>{r}</option>)}</select></label>
          <label className="text-sm font-medium">Frame rate
            <select className={field} value={settings.frameRate} onChange={e => set('frameRate', Number(e.target.value) as FrameRate)}>
              {[15, 30, 60].map(r => <option key={r} value={r}>{r} FPS</option>)}</select></label>
        </div>
        <button onClick={() => onChange(DEFAULT_SETTINGS)} className="text-sm font-semibold text-blue-600 hover:underline">Reset to defaults</button>
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold">Backup & Restore · ব্যাকআপ</h2>
        <p className="text-sm text-slate-500">Everything lives in this browser. Download an archive regularly: large videos make large files.</p>
        <div className="flex gap-3">
          <button disabled={!!busy || !records.length} onClick={backup} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Download archive</button>
          <button disabled={!!busy} onClick={() => file.current?.click()} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold hover:bg-slate-200">Restore archive</button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={e => void restore(e.target.files?.[0])} />
        </div>
        {(busy || msg) && <p role="status" className="text-sm text-slate-600">{busy || msg}</p>}
      </section>

      <section className={`${card} border border-red-200`}>
        <h2 className="text-lg font-bold text-red-700">Danger zone</h2>
        <button onClick={() => setConfirm(true)} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white">Clear all history & media</button>
      </section>

      {confirm && <ConfirmModal title="Clear everything?" message="All meetings and their media will be permanently deleted from this browser." confirmLabel="Delete all"
        onCancel={() => setConfirm(false)} onConfirm={async () => { await onClearAll(); setConfirm(false); }} />}
      {restored && <ImportSuccessModal {...restored} onClose={() => setRestored(null)} />}
    </div>
  );
}
