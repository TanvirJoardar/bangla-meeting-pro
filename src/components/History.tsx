import { useEffect, useMemo, useState } from 'react';
import type { MeetingRecord, RecordStatus } from '../types';
import { getMediaBlob } from '../services/db';
import { timestampToSeconds } from '../services/audioUtils';
import { suggestMeetingTitle } from '../services/analysisService';
import { downloadBlob, extFor, safeName } from '../services/download';
import ConfirmModal from './ConfirmModal';

interface Props {
  records: MeetingRecord[]; compact?: boolean; busyId?: string;
  onOpen: (id: string) => void; onRetry: (id: string) => void;
  onUpdate: (id: string, patch: Partial<MeetingRecord>) => void;
  onDelete: (id: string) => void | Promise<void>; onClear: () => void | Promise<void>;
}
type Sort = 'date-desc' | 'date-asc' | 'title-asc' | 'title-desc' | 'duration-desc';

const badge: Record<RecordStatus, string> = {
  completed: 'bg-emerald-100 text-emerald-700', processing: 'bg-blue-100 text-blue-700', failed: 'bg-red-100 text-red-700',
};

export function buildReport(r: MeetingRecord): string {
  const a = r.analysis;
  const tr = (l: { timestamp: string; speaker: string; text: string }[]) => l.map(p => `[${p.timestamp}] ${p.speaker}: ${p.text}`).join('\n');
  const tk = (l: { text: string; completed: boolean }[]) => l.map(t => `- [${t.completed ? 'x' : ' '}] ${t.text}`).join('\n');
  return [`${r.title}`, `${r.date} · ${r.duration}`, '',
    '== সারসংক্ষেপ ==', a?.summaryBn ?? '', '', '== Summary ==', a?.summaryEn ?? '', '',
    '== কাজ ==', tk(a?.tasksBn ?? []), '', '== Action items ==', tk(a?.tasksEn ?? []), '',
    '== বাংলা ট্রান্সক্রিপ্ট ==', tr(a?.transcriptionBn ?? []), '', '== English transcript ==', tr(a?.transcriptionEn ?? [])].join('\n');
}

const ts = (r: MeetingRecord) => r.createdAt ?? Number(r.id);
const toLocalInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export default function History({ records, compact, busyId, onOpen, onRetry, onUpdate, onDelete, onClear }: Props) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('date-desc');
  const [status, setStatus] = useState<'all' | RecordStatus>('all');
  const [media, setMedia] = useState<'all' | 'audio' | 'video'>('all');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [arm, setArm] = useState<string | null>(null);            // two-click delete
  const [playing, setPlaying] = useState<{ rec: MeetingRecord; url: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [editingDate, setEditingDate] = useState<string | null>(null);

  useEffect(() => { if (!arm) return; const t = setTimeout(() => setArm(null), 4000); return () => clearTimeout(t); }, [arm]);
  useEffect(() => () => { if (playing) URL.revokeObjectURL(playing.url); }, [playing]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return records
      .filter(r => (!s || r.title.toLowerCase().includes(s)) && (status === 'all' || r.status === status) && (media === 'all' || r.mediaType === media))
      .sort((x, y) => ({
        'date-desc': ts(y) - ts(x), 'date-asc': ts(x) - ts(y),
        'title-asc': x.title.localeCompare(y.title), 'title-desc': y.title.localeCompare(x.title),
        'duration-desc': timestampToSeconds(y.duration) - timestampToSeconds(x.duration),
      }[sort]));
  }, [records, q, sort, status, media]);

  const play = async (rec: MeetingRecord) => {
    const b = await getMediaBlob(rec.id);
    if (b) setPlaying({ rec, url: URL.createObjectURL(b) });
  };
  const dlMedia = async (r: MeetingRecord) => { const b = await getMediaBlob(r.id); if (b) downloadBlob(b, `${safeName(r.title)}.${extFor(b.type)}`); };
  const dlReport = (r: MeetingRecord) => downloadBlob(new Blob([buildReport(r)], { type: 'text/plain;charset=utf-8' }), `${safeName(r.title)}.txt`);
  const commit = (r: MeetingRecord) => { if (draft.trim()) onUpdate(r.id, { title: draft.trim() }); setEditing(null); };
  const commitDate = (r: MeetingRecord, v: string) => {
    const ms = new Date(v).getTime();
    setEditingDate(null);
    if (Number.isFinite(ms)) onUpdate(r.id, { createdAt: ms, date: new Date(ms).toLocaleString() });
  };
  const aiTitle = async (r: MeetingRecord) => {
    setAiBusy(r.id);
    try { const t = await suggestMeetingTitle(r.analysis?.summaryEn || r.analysis?.summaryBn || r.title); onUpdate(r.id, { title: t }); }
    catch { /* leave title unchanged */ } finally { setAiBusy(null); }
  };

  const sel = 'rounded-lg border bg-white px-2 py-1.5 text-xs';
  return (
    <section aria-label="Meeting history" className="space-y-4">
      {compact ? <h2 className="font-bold">Recent Meeting Insights</h2> : (
        <div className="flex flex-wrap items-center gap-2">
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search title…" aria-label="Search" className="min-w-[200px] flex-1 rounded-xl border px-3 py-2 text-sm" />
          <select aria-label="Sort" className={sel} value={sort} onChange={e => setSort(e.target.value as Sort)}>
            <option value="date-desc">Newest</option><option value="date-asc">Oldest</option><option value="title-asc">Title A–Z</option>
            <option value="title-desc">Title Z–A</option><option value="duration-desc">Longest</option></select>
          <select aria-label="Status" className={sel} value={status} onChange={e => setStatus(e.target.value as any)}>
            <option value="all">All status</option><option value="completed">Completed</option><option value="processing">Processing</option><option value="failed">Failed</option></select>
          <select aria-label="Media type" className={sel} value={media} onChange={e => setMedia(e.target.value as any)}>
            <option value="all">All media</option><option value="audio">Audio</option><option value="video">Video</option></select>
          {!!records.length && <button onClick={() => setConfirmClear(true)} className="text-xs font-bold text-red-600 hover:underline">Clear all</button>}
        </div>
      )}

      {!compact && !!records.length && <p className="text-xs font-semibold text-slate-500">Showing {list.length} of {records.length} meetings</p>}

      {!list.length && <p className="card p-8 text-center text-sm text-slate-400">{records.length ? 'No meetings match your filters.' : 'No meetings yet. Record or import one to begin.'}</p>}

      <div className={`grid gap-4 ${compact ? 'md:grid-cols-2 xl:grid-cols-4' : 'md:grid-cols-2'}`}>
        {list.map(r => (
          <article key={r.id} className="flex flex-col gap-3 card p-4">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
              <span className="rounded bg-slate-100 px-1.5 py-0.5">{r.source === 'import' ? 'UPLOAD' : 'LIVE'}</span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5">{r.mediaType.toUpperCase()}</span>
              <span className={`rounded px-1.5 py-0.5 ${badge[r.status]}`}>{r.status.toUpperCase()}</span>
              <span className="ml-auto text-slate-400">{r.duration}</span>
            </div>

            {editing === r.id
              ? <input autoFocus value={draft} onChange={e => setDraft(e.target.value)} onBlur={() => commit(r)} onKeyDown={e => { if (e.key === 'Enter') commit(r); if (e.key === 'Escape') setEditing(null); }} className="rounded-lg border px-2 py-1 font-bold" />
              : <div className="flex items-start justify-between gap-2">
                  <h3 className="font-bold leading-snug">{r.title}</h3>
                  <span className="flex shrink-0 gap-1">
                    <button aria-label="Edit title" onClick={() => { setEditing(r.id); setDraft(r.title); }} className="text-xs text-slate-400 hover:text-slate-700">✎</button>
                    {r.analysis && <button aria-label="AI title" disabled={aiBusy === r.id} onClick={() => void aiTitle(r)} className="text-xs text-slate-400 hover:text-blue-600 disabled:opacity-40">✨</button>}
                  </span>
                </div>}
            {editingDate === r.id
              ? <input type="datetime-local" autoFocus defaultValue={toLocalInput(ts(r))} aria-label="Meeting date and time" className="rounded border px-1 py-0.5 text-xs"
                  onBlur={e => commitDate(r, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditingDate(null); }} />
              : <p className="text-xs text-slate-400">{r.date} <button aria-label="Edit date and time" onClick={() => setEditingDate(r.id)} className="ml-1 hover:text-slate-700">✎</button></p>}
            {r.analysis && <p className="line-clamp-3 text-sm text-slate-600">{r.analysis.summaryEn || r.analysis.summaryBn}</p>}
            {r.status === 'failed' && r.error && <p className="text-xs text-red-600">{r.error}</p>}

            <div className="mt-auto flex flex-wrap gap-2 text-xs font-semibold">
              {r.status === 'completed' && <button onClick={() => onOpen(r.id)} className="rounded-lg bg-blue-600 px-3 py-1.5 text-white">View Report</button>}
              {r.status !== 'completed' && <button disabled={busyId === r.id || r.status === 'processing'} onClick={() => onRetry(r.id)} className="rounded-lg bg-amber-500 px-3 py-1.5 text-white disabled:opacity-40">{r.analysis ? 'Re-analyze' : 'Analyze Now'}</button>}
              {!compact && <>
                <button onClick={() => void play(r)} className="rounded-lg bg-slate-100 px-3 py-1.5">Play</button>
                <button onClick={() => void dlMedia(r)} className="rounded-lg bg-slate-100 px-3 py-1.5">Media</button>
                {r.analysis && <button onClick={() => dlReport(r)} className="rounded-lg bg-slate-100 px-3 py-1.5">Report .txt</button>}
              </>}
              <button onClick={() => arm === r.id ? (setArm(null), void onDelete(r.id)) : setArm(r.id)}
                className={`ml-auto rounded-lg px-3 py-1.5 ${arm === r.id ? 'bg-red-600 text-white' : 'text-red-600 hover:bg-red-50'}`}>{arm === r.id ? 'Confirm?' : 'Delete'}</button>
            </div>
          </article>
        ))}
      </div>

      {playing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" role="dialog" aria-modal="true" onClick={() => setPlaying(null)} onKeyDown={e => e.key === 'Escape' && setPlaying(null)}>
          <div className="w-full max-w-3xl card p-4" onClick={e => e.stopPropagation()}>
            <div className="mb-2 flex justify-between"><h3 className="font-bold">{playing.rec.title}</h3><button autoFocus onClick={() => setPlaying(null)}>✕</button></div>
            {playing.rec.mediaType === 'video'
              ? <video src={playing.url} controls autoPlay className="w-full rounded-xl bg-black" />
              : <audio src={playing.url} controls autoPlay className="w-full" />}
          </div>
        </div>
      )}
      {confirmClear && <ConfirmModal title="Clear all history?" message="All meetings and media will be permanently deleted." confirmLabel="Delete all"
        onCancel={() => setConfirmClear(false)} onConfirm={async () => { await onClear(); setConfirmClear(false); }} />}
    </section>
  );
}
