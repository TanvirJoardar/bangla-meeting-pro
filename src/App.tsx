import { useCallback, useEffect, useRef, useState } from 'react';
import { AppSettings, DEFAULT_SETTINGS, MeetingRecord, View } from './types';
import Recorder from './components/Recorder';
import ImportSession from './components/ImportSession';
import SaveModal from './components/SaveModal';
import Results from './components/Results';
import History from './components/History';
import Settings from './components/Settings';
import { loadAIConfig } from './ai/config';
import ProcessingHub from './components/ProcessingHub';
import { Headline, Guide } from './components/HomeExtras';
import { Icon, Logo, type IconName } from './components/ui';
import { BRAND } from './brand';
import { isDark, setTheme, useTheme } from './services/theme';
import { analyzeMeetingAudioSegmented } from './services/analysisService';
import { formatTime, getMediaDurationSec, splitAudioAtSilence } from './services/audioUtils';
import { clearAllMediaBlobs, deleteMediaBlob, getMediaBlob, requestPersistentStorage, saveMediaBlob } from './services/db';

const read = <T,>(key: string, fallback: T): T => {
  try { const v = localStorage.getItem(key); return v ? { ...(Array.isArray(fallback) ? [] : fallback as object), ...JSON.parse(v) } as T : fallback; }
  catch { return fallback; }
};
const loadHistory = (): MeetingRecord[] => {
  try {
    const list = JSON.parse(localStorage.getItem('meeting_history') || '[]') as MeetingRecord[];
    // A record left "processing" by a closed tab can never finish: mark it retryable.
    return list.map(r => r.status === 'processing' ? { ...r, status: 'failed' as const, error: 'Interrupted. Retry analysis.' } : r);
  } catch { return []; }
};

export default function App() {
  const theme = useTheme(), dark = isDark(theme);
  const [view, setView] = useState<View>('home');
  const [records, setRecords] = useState<MeetingRecord[]>(loadHistory);
  const [settings, setSettings] = useState<AppSettings>(() => read('meeting_settings', DEFAULT_SETTINGS));
  const [openId, setOpenId] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);          // record id awaiting a title
  const [job, setJob] = useState<{ id: string; pct: number; label: string } | null>(null);
  const [toast, setToast] = useState('');
  const pending = useRef(new Map<string, Blob>());                     // audio source for not-yet-analyzed records
  const abort = useRef<AbortController | null>(null);

  useEffect(() => { void requestPersistentStorage(); }, []);
  useEffect(() => {
    try { localStorage.setItem('meeting_history', JSON.stringify(records)); }
    catch { setToast('Storage is full. Download a backup and clear old meetings.'); }
  }, [records]);
  useEffect(() => { localStorage.setItem('meeting_settings', JSON.stringify(settings)); }, [settings]);

  const update = useCallback((id: string, patch: Partial<MeetingRecord>) =>
    setRecords(rs => rs.map(r => r.id === id ? { ...r, ...patch } : r)), []);

  const analyze = useCallback(async (id: string) => {
    if (!loadAIConfig().model) { setToast('Choose an AI provider and model first. আগে এআই মডেল বাছুন।'); setView('settings'); update(id, { status: 'failed', error: 'No AI model selected' }); return; }
    abort.current?.abort();
    const ctl = abort.current = new AbortController();
    update(id, { status: 'processing', error: undefined });
    setJob({ id, pct: 0, label: 'Preparing audio' });
    try {
      const source = pending.current.get(id) ?? await getMediaBlob(id);
      if (!source) throw new Error('Media file not found in this browser.');
      const chunks = await splitAudioAtSilence(source);
      const analysis = await analyzeMeetingAudioSegmented(chunks, (pct, label) => setJob({ id, pct, label }), ctl.signal);
      update(id, { analysis, status: 'completed', error: undefined });
      pending.current.delete(id);
      setOpenId(id); setView('home');
    } catch (e: any) {
      update(id, { status: 'failed', error: e?.message ?? 'Analysis failed' });
      if (e?.message !== 'Cancelled') setToast(`Analysis failed: ${e?.message}`);
    } finally { setJob(j => j?.id === id ? null : j); }
  }, [update]);

  const addRecord = async (media: Blob, analysisSource: Blob, duration: string, source: 'record' | 'import') => {
    const now = Date.now(), id = now.toString();
    const rec: MeetingRecord = {
      id, createdAt: now, date: new Date(now).toLocaleString(), duration, source, status: 'processing',
      title: `Meeting ${new Date().toLocaleString()}`, mediaType: media.type.startsWith('video') ? 'video' : 'audio',
    };
    try { await saveMediaBlob(id, media); } catch { setToast('Could not save media locally (storage full?).'); }
    pending.current.set(id, analysisSource);
    setRecords(rs => [rec, ...rs]);
    setNaming(id);
  };

  const onImport = async (file: File) => {
    try { await addRecord(file, file, formatTime(await getMediaDurationSec(file)), 'import'); }
    catch (e: any) { setToast(e.message); }
  };

  const confirmName = (title: string) => { const id = naming!; setNaming(null); update(id, { title }); void analyze(id); };
  const cancelName = () => { const id = naming!; setNaming(null); update(id, { status: 'failed', error: 'Saved without analysis' }); };

  const remove = async (id: string) => { await deleteMediaBlob(id).catch(() => {}); setRecords(rs => rs.filter(r => r.id !== id)); };
  const clearAll = async () => { await clearAllMediaBlobs().catch(() => {}); setRecords([]); setOpenId(null); };

  const current = records.find(r => r.id === openId);
  const tabs: [View, string, IconName][] = [['home', 'Home', 'home'], ['import', 'Import', 'upload'], ['history', 'History & Chats', 'history'], ['settings', 'Settings', 'settings']];
  const busy = !!job;

  return (
    <div className="min-h-screen pb-14">
      <header className="sticky top-0 z-30 border-b bg-[color-mix(in_srgb,var(--surface)_88%,transparent)] backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-3 py-2.5">
            <Logo />
            <div className="leading-tight"><div className="text-[15px] font-extrabold tracking-tight">{BRAND.name}</div><div className="hidden text-xs text-slate-500 sm:block">{BRAND.tagline}</div></div>
          </div>
          <nav className="flex self-stretch" aria-label="Main">
            {tabs.map(([v, label, icon]) => (
              <button key={v} onClick={() => { setView(v); setOpenId(null); }} aria-current={view === v ? 'page' : undefined}
                className={`relative flex items-center gap-2 px-3.5 text-sm font-semibold transition-colors ${view === v ? 'text-blue-700' : 'text-slate-500 hover:text-slate-900'}`}>
                <Icon name={icon} /><span className="hidden md:inline">{label}</span>
                {view === v && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-blue-600" />}
              </button>
            ))}
          </nav>
          <button onClick={() => setTheme({ mode: dark ? 'light' : 'dark' })} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="grid h-9 w-9 place-items-center rounded-lg border text-slate-600 hover:bg-slate-50"><Icon name={dark ? 'sun' : 'moon'} /></button>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] space-y-6 p-4">
        {job && <ProcessingHub job={job} onCancel={() => abort.current?.abort()} />}

        {view === 'home' && (current
          ? <Results record={current} onUpdate={patch => update(current.id, patch)} onBack={() => setOpenId(null)} />
          : <>
              <Headline records={records} />
              <Recorder settings={settings} onNoiseToggle={v => setSettings(s => ({ ...s, enableNoiseCancellation: v }))}
                onComplete={(full, audio, dur) => void addRecord(full, audio, dur, 'record')} />
              <History compact records={records.slice(0, 4)} busyId={job?.id} onOpen={id => setOpenId(id)} onRetry={id => void analyze(id)}
                onUpdate={update} onDelete={remove} onClear={clearAll} />
              <Guide />
            </>)}
        {view === 'import' && <ImportSession onFile={f => void onImport(f)} />}
        {view === 'history' && (
          current && openId
            ? <Results record={current} backLabel="← Back to history" onUpdate={patch => update(current.id, patch)} onBack={() => setOpenId(null)} />
            : <History records={records} busyId={job?.id} onOpen={id => setOpenId(id)} onRetry={id => void analyze(id)}
                onUpdate={update} onDelete={remove} onClear={clearAll} />)}
        {view === 'settings' && <Settings settings={settings} onChange={setSettings} records={records}
          onRestore={merged => setRecords(merged)} onClearAll={clearAll} />}
      </main>

      {naming && <SaveModal defaultTitle={records.find(r => r.id === naming)?.title ?? 'Meeting'} onConfirm={confirmName} onCancel={cancelName} />}
      {toast && (
        <div role="alert" className="fixed bottom-14 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-ink px-4 py-2 text-sm text-white shadow-lg">
          {toast} <button className="ml-3 font-bold" onClick={() => setToast('')}>×</button>
        </div>
      )}
      <footer className="fixed inset-x-0 bottom-0 z-20 border-t bg-[color-mix(in_srgb,var(--surface)_92%,transparent)] px-4 py-1.5 text-xs text-slate-500 backdrop-blur">
        <span className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-5 gap-y-0.5">
          <span className="flex items-center gap-2 font-semibold text-slate-700"><span className={`h-2 w-2 rounded-full ${busy ? 'animate-pulse bg-[var(--gold)]' : 'bg-emerald-500'}`} />{busy ? 'Analyzing in segments' : 'Engine idle'}</span>
          <span className="hidden sm:inline">Silence-aware splitting enabled</span>
          <span className="hidden md:inline">Optimized for large meetings (20 min and longer)</span>
        </span>
      </footer>
    </div>
  );
}
