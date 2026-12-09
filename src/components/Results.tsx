import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ChatMessage, MeetingAnalysis, MeetingRecord, Task } from '../types';
import { getMediaBlob } from '../services/db';
import { timestampToSeconds } from '../services/audioUtils';
import { extractTasks, formatTranscript, regenerateBranchName, streamChat } from '../services/analysisService';

interface Props { record: MeetingRecord; onUpdate: (patch: Partial<MeetingRecord>) => void; onBack: () => void; backLabel?: string }
type Lang = 'bn' | 'en';
const card = 'card p-5';
const speakerColor = (name: string) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return `hsl(${h} 60% var(--speaker-l))`; };
const copy = (t: string) => navigator.clipboard?.writeText(t).catch(() => {});

export default function Results({ record, onUpdate, onBack, backLabel = 'New Meeting' }: Props) {
  const a = record.analysis as MeetingAnalysis;
  const [lang, setLang] = useState<Lang>('bn');
  const [tab, setTab] = useState<'transcript' | 'chat'>('transcript');
  const [speaker, setSpeaker] = useState('all');
  const [time, setTime] = useState(0);
  const [mediaUrl, setMediaUrl] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[]>(a.chatHistory ?? []);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [branchBusy, setBranchBusy] = useState(false);
  const [newTask, setNewTask] = useState('');
  const [finding, setFinding] = useState(false);
  const [findMsg, setFindMsg] = useState('');
  const [leftTab, setLeftTab] = useState<'summary' | 'actions'>('summary');
  const [split, setSplit] = useState<number>(() => { try { const v = Number(localStorage.getItem('meeting_split')); return v >= 28 && v <= 72 ? v : 45; } catch { return 45; } });
  const [dragging, setDragging] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const lines = useRef<(HTMLLIElement | null)[]>([]);
  const ctl = useRef<AbortController | null>(null);

  // Always patch from the latest analysis (a ref), never a render-time closure: debounced/async writers
  // (chat auto-save, task scan) would otherwise overwrite edits made in the meantime.
  const aRef = useRef(a);
  aRef.current = a;
  const patch = (p: Partial<MeetingAnalysis>) => {
    aRef.current = { ...aRef.current, ...p };
    onUpdate({ analysis: aRef.current });
  };
  const chatDirty = useRef(false);
  const transcript = lang === 'bn' ? a.transcriptionBn : a.transcriptionEn;
  const tasks = lang === 'bn' ? a.tasksBn : a.tasksEn;
  const summary = lang === 'bn' ? a.summaryBn : a.summaryEn;
  const speakers = useMemo(() => [...new Set([...a.transcriptionBn, ...a.transcriptionEn].map(p => p.speaker))], [a]);

  useEffect(() => {
    let url = '';
    getMediaBlob(record.id).then(b => b && setMediaUrl(url = URL.createObjectURL(b))).catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [record.id]);

  const active = useMemo(() => {
    let idx = -1;
    transcript.forEach((p, i) => { if (timestampToSeconds(p.timestamp) <= time + 0.25) idx = i; });
    return idx;
  }, [transcript, time]);
  useEffect(() => { if (tab === 'transcript') lines.current[active]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [active, tab]);

  const seek = (ts: string) => { const m = media.current; if (m) { m.currentTime = timestampToSeconds(ts); void m.play(); } };

  const rename = (from: string, to: string) => {
    setEditing(null);
    to = to.trim();
    if (!to || to === from) return;
    const sw = (s: string) => s.split(from).join(to);
    const map = (l: typeof a.transcriptionBn) => l.map(p => p.speaker === from ? { ...p, speaker: to } : p);
    const mt = (l: Task[]) => l.map(t => ({ ...t, text: sw(t.text) }));
    patch({ transcriptionBn: map(a.transcriptionBn), transcriptionEn: map(a.transcriptionEn), summaryBn: sw(a.summaryBn), summaryEn: sw(a.summaryEn), tasksBn: mt(a.tasksBn), tasksEn: mt(a.tasksEn) });
    if (speaker === from) setSpeaker(to);
  };

  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  // Bengali/English lists are index-aligned: edit both together when they are.
  const editTasks = (fn: (l: Task[]) => Task[]) => {
    if (a.tasksBn.length === a.tasksEn.length) patch({ tasksBn: fn(a.tasksBn), tasksEn: fn(a.tasksEn) });
    else patch(lang === 'bn' ? { tasksBn: fn(a.tasksBn) } : { tasksEn: fn(a.tasksEn) });
  };
  const toggleTask = (i: number) => editTasks(l => l.map((t, j) => j === i ? { ...t, completed: !t.completed } : t));
  const removeTask = (i: number) => editTasks(l => l.filter((_, j) => j !== i));
  const addTask = () => {
    const text = newTask.trim();
    if (!text) return;
    setNewTask(''); editTasks(l => [...l, { text, completed: false }]);
  };

  const transcriptText = useMemo(() => (a.transcriptionEn.length ? a.transcriptionEn : a.transcriptionBn)
    .map(p => `[${p.timestamp}] ${p.speaker}: ${p.text}`).join('\n'), [a]);

  const findMissed = async () => {
    setFinding(true); setFindMsg('');
    try {
      const r = await extractTasks(formatTranscript(aRef.current.transcriptionEn), formatTranscript(aRef.current.transcriptionBn));
      const cur = aRef.current;
      const known = new Set(cur.tasksEn.map(t => norm(t.text)));
      const fresh = r.tasksEn.map((_, i) => i).filter(i => !known.has(norm(r.tasksEn[i].text)));
      if (fresh.length) patch({ tasksEn: [...cur.tasksEn, ...fresh.map(i => r.tasksEn[i])], tasksBn: [...cur.tasksBn, ...fresh.map(i => r.tasksBn[i])] });
      setFindMsg(fresh.length ? `${fresh.length} new item(s) added` : 'No new items found');
    } catch (e: any) { setFindMsg(`Failed: ${e.message}`); } finally { setFinding(false); }
  };

  const send = async () => {
    const q = input.trim();
    if (!q || streaming) return;
    chatDirty.current = true;
    const history = msgs;
    setInput(''); setStreaming(true);
    setMsgs([...history, { role: 'user', text: q }, { role: 'model', text: '' }]);
    ctl.current = new AbortController();
    let acc = '';
    try {
      for await (const t of streamChat(transcriptText, q, history, ctl.current.signal)) {
        acc += t; setMsgs(m => [...m.slice(0, -1), { role: 'model', text: acc }]);
      }
    } catch (e: any) {
      if (e?.name !== 'AbortError') setMsgs(m => [...m.slice(0, -1), { role: 'model', text: acc || `⚠ ${e.message}` }]);
    } finally { setStreaming(false); }
  };
  useEffect(() => () => ctl.current?.abort(), []);

  // Debounced chat persistence (only when not mid-stream).
  useEffect(() => {
    if (streaming || !chatDirty.current) return;
    const t = setTimeout(() => { patch({ chatHistory: msgs.filter(m => m.text) }); chatDirty.current = false; }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [msgs, streaming]);

  // Player/transcript divider: pointer drag, arrow keys, double-click to reset. Width is remembered.
  const clampSplit = (v: number) => Math.min(72, Math.max(28, v));
  const saveSplit = (v: number) => { try { localStorage.setItem('meeting_split', String(Math.round(v))); } catch { /* ignore */ } };
  useEffect(() => {
    document.body.style.userSelect = dragging ? 'none' : '';
    document.body.style.cursor = dragging ? 'col-resize' : '';
    return () => { document.body.style.userSelect = ''; document.body.style.cursor = ''; };
  }, [dragging]);

  const refreshBranch = async () => {
    setBranchBusy(true);
    try { patch({ branchName: await regenerateBranchName(a.summaryEn || a.summaryBn) }); } catch { /* keep old */ } finally { setBranchBusy(false); }
  };

  const checklist = tasks.map(t => `- [${t.completed ? 'x' : ' '}] ${t.text}${t.owner || t.due ? ` (${[t.owner, t.due].filter(Boolean).join(', ')})` : ''}`).join('\n');
  const shown = transcript.map((p, i) => ({ p, i })).filter(({ p }) => speaker === 'all' || p.speaker === speaker);

  const tabCls = (on: boolean) => `rounded-lg px-3 py-1 text-sm font-bold ${on ? 'bg-blue-50 text-blue-700' : 'text-slate-500 hover:text-slate-800'}`;
  const open = tasks.filter(t => !t.completed).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="font-reading text-2xl font-semibold">{record.title}</h1><p className="text-xs text-slate-500">{record.date} · {record.duration}</p></div>
        <div className="flex items-center gap-2">
          <div className="flex overflow-hidden rounded-xl border" role="group" aria-label="Language">
            {(['bn', 'en'] as Lang[]).map(l => <button key={l} onClick={() => setLang(l)} aria-pressed={lang === l}
              className={`px-4 py-1.5 text-sm font-bold ${lang === l ? 'bg-blue-600 text-white' : 'bg-white'}`}>{l === 'bn' ? 'বাংলা' : 'English'}</button>)}
          </div>
          <button onClick={onBack} className="rounded-xl bg-ink px-4 py-1.5 text-sm font-bold text-white">{backLabel}</button>
        </div>
      </div>

      <div ref={grid} style={{ '--cols': `${split}fr 16px ${100 - split}fr` } as CSSProperties}
        className="grid gap-4 lg:items-start lg:gap-0 lg:[grid-template-columns:var(--cols)]">
        {/* LEFT: player + summary / action items */}
        <div className="min-w-0 space-y-4">
          <div className={card}>
            {record.mediaType === 'video'
              ? <video ref={media} src={mediaUrl || undefined} controls className="w-full rounded-xl bg-black" onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
              : <div className="rounded-xl bg-gradient-to-br from-[#14414a] to-[#071f26] p-8">
                  <audio ref={media} src={mediaUrl || undefined} controls className="w-full" onTimeUpdate={e => setTime(e.currentTarget.currentTime)} /></div>}
            {!mediaUrl && <p className="mt-2 text-xs text-slate-500">Media not available in this browser.</p>}
          </div>

          <div className={card}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div role="tablist" aria-label="Summary and action items" className="flex gap-1">
                <button role="tab" aria-selected={leftTab === 'summary'} onClick={() => setLeftTab('summary')} className={tabCls(leftTab === 'summary')}>AI Summary</button>
                <button role="tab" aria-selected={leftTab === 'actions'} onClick={() => setLeftTab('actions')} className={tabCls(leftTab === 'actions')}>
                  Action Items <span className="ml-1 rounded-full bg-slate-100 px-1.5 text-[10px] text-slate-600">{open}/{tasks.length}</span></button>
              </div>
              {leftTab === 'summary'
                ? <button onClick={() => copy(summary)} className="text-xs font-semibold text-blue-600">Copy</button>
                : <span className="flex gap-3">
                    <button onClick={() => void findMissed()} disabled={finding} className="text-xs font-semibold text-violet-600 disabled:opacity-40">{finding ? 'Scanning…' : 'Find missed items'}</button>
                    <button onClick={() => copy(checklist)} className="text-xs font-semibold text-blue-600">Copy all checklist</button>
                  </span>}
            </div>

            {leftTab === 'summary'
              ? <p className="font-reading whitespace-pre-wrap text-[15px]">{summary || '—'}</p>
              : <>
                  <ul className="space-y-1.5">
                    {!tasks.length && <li className="text-sm text-slate-400">No action items yet.</li>}
                    {tasks.map((t, i) => (
                      <li key={i} className="flex items-start gap-2 text-sm">
                        <input type="checkbox" checked={t.completed} onChange={() => toggleTask(i)} className="mt-1" aria-label={t.text} />
                        <span className="flex-1">
                          <span className={t.completed ? 'text-slate-400 line-through' : ''}>{t.text}</span>
                          {(t.owner || t.due || t.timestamp) && (
                            <span className="ml-2 inline-flex flex-wrap gap-1 align-middle text-[10px] font-bold">
                              {t.owner && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-700">{t.owner}</span>}
                              {t.due && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-700">{t.due}</span>}
                              {t.timestamp && <button onClick={() => { setTab('transcript'); seek(t.timestamp!); }} title="Jump to this moment" className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-blue-700 hover:underline">{t.timestamp}</button>}
                            </span>)}
                        </span>
                        <button aria-label="Delete item" onClick={() => removeTask(i)} className="text-slate-300 hover:text-red-500">✕</button>
                      </li>))}
                  </ul>
                  <div className="mt-3 flex gap-2">
                    <input value={newTask} onChange={e => setNewTask(e.target.value)} onKeyDown={e => e.key === 'Enter' && addTask()} placeholder="Add an action item…" className="flex-1 rounded-lg border px-2 py-1.5 text-sm" />
                    <button onClick={addTask} disabled={!newTask.trim()} className="rounded-lg bg-ink px-3 text-xs font-bold text-white disabled:opacity-40">Add</button>
                  </div>
                  {findMsg && <p role="status" className="mt-2 text-xs text-slate-500">{findMsg}</p>}
                  <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 p-3">
                    <code className="flex-1 truncate text-xs">{a.branchName || 'feature/meeting-branch'}</code>
                    <button onClick={() => copy(a.branchName ?? '')} className="text-xs font-semibold text-blue-600">Copy</button>
                    <button onClick={() => void refreshBranch()} disabled={branchBusy} className="text-xs font-semibold text-slate-600 disabled:opacity-40">{branchBusy ? '…' : '↻ Refresh'}</button>
                  </div>
                </>}
          </div>
        </div>

        {/* DIVIDER: drag, arrow keys, double-click resets */}
        <div role="separator" aria-orientation="vertical" aria-label="Resize player and transcript" aria-valuemin={28} aria-valuemax={72} aria-valuenow={Math.round(split)} tabIndex={0}
          onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
          onPointerMove={e => {
            if (!dragging || !grid.current) return;
            const r = grid.current.getBoundingClientRect();
            setSplit(clampSplit(((e.clientX - r.left) / r.width) * 100));
          }}
          onPointerUp={e => { e.currentTarget.releasePointerCapture(e.pointerId); setDragging(false); saveSplit(split); }}
          onDoubleClick={() => { setSplit(45); saveSplit(45); }}
          onKeyDown={e => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const v = clampSplit(split + (e.key === 'ArrowLeft' ? -2 : 2)); setSplit(v); saveSplit(v);
          }}
          title="Drag to resize · double-click to reset"
          className="group hidden cursor-col-resize touch-none select-none justify-center self-stretch outline-none lg:flex">
          <div className={`my-2 w-1 rounded-full transition-colors ${dragging ? 'bg-blue-500' : 'bg-slate-200 group-hover:bg-blue-400 group-focus-visible:bg-blue-500'}`} />
        </div>

        {/* RIGHT: transcript / chat gets the full height */}
        <div className="min-w-0 lg:sticky lg:top-16">
          <div className={`${card} flex h-[70vh] flex-col lg:h-[calc(100vh-12rem)] lg:min-h-[420px]`}>
            <div className="mb-3 flex items-center justify-between">
              <div role="tablist" className="flex gap-1">
                {(['transcript', 'chat'] as const).map(t => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                  className={tabCls(tab === t)}>{t === 'chat' ? 'AI Chat' : 'Transcript'}</button>)}
              </div>
              {tab === 'transcript'
                ? <select aria-label="Filter speaker" value={speaker} onChange={e => setSpeaker(e.target.value)} className="rounded-lg border px-2 py-1 text-xs">
                    <option value="all">All speakers ({speakers.length})</option>{speakers.map(s => <option key={s}>{s}</option>)}</select>
                : <button onClick={() => { ctl.current?.abort(); setMsgs([]); patch({ chatHistory: [] }); }} className="text-xs font-semibold text-slate-500 hover:text-red-600">Clear</button>}
            </div>
          {tab === 'transcript' ? (
            <ul className="flex-1 space-y-1 overflow-y-auto">
              {!shown.length && <li className="text-sm text-slate-400">[No audible speech detected]</li>}
              {shown.map(({ p, i }) => (
                <li key={i} ref={el => { lines.current[i] = el; }} className={`rounded-lg p-2 text-sm ${i === active ? 'bg-blue-50 shadow-[inset_3px_0_0_var(--gold)]' : ''}`}>
                  <button onClick={() => seek(p.timestamp)} className="mr-2 font-mono text-xs font-bold text-blue-600 hover:underline">{p.timestamp}</button>
                  {editing === p.speaker + i
                    ? <input autoFocus defaultValue={p.speaker} className="mr-2 w-28 rounded border px-1 text-xs font-bold" onBlur={e => rename(p.speaker, e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setEditing(null); }} />
                    : <button title="Rename speaker" onClick={() => setEditing(p.speaker + i)} className="mr-2 text-xs font-bold hover:underline" style={{ color: speakerColor(p.speaker) }}>{p.speaker}</button>}
                  <span className="font-reading text-[15px]">{p.text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <div className="flex-1 space-y-3 overflow-y-auto" aria-live="polite">
                {!msgs.length && <p className="text-sm text-slate-400">Ask anything about this meeting. মিটিং নিয়ে প্রশ্ন করুন।</p>}
                {msgs.map((m, i) => (
                  <div key={i} className={`max-w-[90%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === 'user' ? 'ml-auto bg-blue-600 text-white' : 'bg-slate-100'}`}>
                    {m.text || (streaming ? '…' : '')}</div>))}
              </div>
              <div className="mt-3 flex gap-2">
                <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && void send()} placeholder="Type a question…"
                  className="flex-1 rounded-xl border px-3 py-2 text-sm" />
                <button onClick={() => void send()} disabled={streaming || !input.trim()} className="rounded-xl bg-blue-600 px-4 text-sm font-bold text-white disabled:opacity-40">Send</button>
              </div>
            </>
          )}
          </div>
        </div>
      </div>
    </div>
  );
}
