import type { ChatMessage, Task } from '../types';
import { AIConfig, AIError } from './types';
import { createProvider, resolveConfig, withResilience } from './providers';

/* The whole AI layer runs in the browser: every call goes straight to the provider you chose. */

interface Ctx { cfg: AIConfig; signal?: AbortSignal }
const ctxOf = (cfg0: Partial<AIConfig>, signal?: AbortSignal): Ctx => ({ cfg: resolveConfig(cfg0), signal });

/** One-shot JSON helper. */
const askJson = async (ctx: Ctx, system: string, prompt: string, schemaHint: string, timeoutMs = 45000): Promise<any> => {
  const p = createProvider(ctx.cfg);
  return withResilience(ctx.cfg, m => p.json({ system, prompt, schemaHint, timeoutMs, signal: ctx.signal }, m));
};

/* ---------- action items + summary: windowed map-reduce so long meetings are never skimmed ---------- */
interface RawTask { en: string; bn: string; owner: string; due: string; ts: string }
const str = (v: unknown) => String(v ?? '').trim();
const cleanTasks = (a: unknown): RawTask[] => (Array.isArray(a) ? a : [])
  .map((t: any) => (typeof t === 'string' ? { en: t } : t))
  .filter((t: any) => t && (t.en || t.t || t.bn || t.text))
  .map((t: any) => ({ en: str(t.en ?? t.t ?? t.text ?? t.bn), bn: str(t.bn ?? t.en ?? t.t ?? t.text), owner: str(t.owner), due: str(t.due), ts: str(t.ts) }));
const dedupe = (l: RawTask[]) => {
  const seen = new Set<string>();
  return l.filter(t => { const k = t.en.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); if (!k || seen.has(k)) return false; seen.add(k); return true; });
};
const mk = (t: RawTask, k: 'en' | 'bn') => ({
  text: t[k] || t.en, completed: false,
  ...(t.owner && { owner: t.owner }), ...(t.due && { due: t.due }), ...(t.ts && { timestamp: t.ts }),
});
const toApi = (l: RawTask[]) => ({ tasksEn: l.map(t => mk(t, 'en')), tasksBn: l.map(t => mk(t, 'bn')) });

const TASK_SHAPE = '[{"en":string,"bn":string,"owner":string,"due":string,"ts":"MM:SS"}]';
const TASK_RULES = `ACTION ITEM RULES (recall matters more than brevity: a missed task is worse than a borderline one):
Capture EVERY: explicit commitment ("I'll...", "I will check"), assignment ("can you...", "X, please..."), group intention ("we need to", "let's", "we should"), follow-up or open question that needs an answer, decision that implies work, meeting/call to schedule, blocker to resolve, reminder, and anything someone agrees to "look into".
Each task is one clear, self-contained sentence (no "that thing"); keep names, ticket ids, numbers and dates. owner = person if stated else "". due = stated date/time else "". ts = MM:SS of the source line ("" if unknown). Give the same task in English (en) and Bengali (bn).
Do not merge different tasks. Do not invent tasks nobody mentioned.`;
const SYS = 'You are a meticulous meeting analyst. Use only what is in the transcript.';
const BRANCH = 'a git branchName (kebab-case, prefixed feature/ fix/ or chore/)';

function windows(text: string, max = 9000, overlap = 4): string[] {
  const out: string[] = []; let cur: string[] = [], len = 0;
  for (const l of text.split('\n')) {
    if (len + l.length > max && cur.length) { out.push(cur.join('\n')); cur = cur.slice(-overlap); len = cur.reduce((n, x) => n + x.length + 1, 0); }
    cur.push(l); len += l.length + 1;
  }
  if (cur.length) out.push(cur.join('\n'));
  return out.length ? out : [''];
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    for (;;) { const i = next++; if (i >= items.length) return; out[i] = await fn(items[i]); }
  }));
  return out;
}

async function analyzeWindowed(ctx: Ctx, text: string, withSummary: boolean) {
  const parts = windows(text);
  if (parts.length === 1) {   // short meeting: one call does everything
    const shape = withSummary ? `{"summaryEn":string,"summaryBn":string,"branchName":string,"tasks":${TASK_SHAPE}}` : `{"tasks":${TASK_SHAPE}}`;
    const extra = withSummary ? `Also write summaryEn and summaryBn (short paragraphs: purpose, key points, decisions) and ${BRANCH}.` : '';
    const o = await askJson(ctx, SYS, `${TASK_RULES}\n${extra}\n\nTRANSCRIPT:\n${parts[0]}`, shape, 120000);
    return { ...o, tasks: dedupe(cleanTasks(o.tasks)) };
  }
  const maps = await pool(parts, 3, p => askJson(ctx, SYS,
    `${TASK_RULES}\nAlso list "notes": 4-8 short strings with the key points and decisions of THIS part (parts overlap by a few lines).\n\nTRANSCRIPT PART:\n${p}`,
    `{"notes":string[],"tasks":${TASK_SHAPE}}`, 120000));
  const all = dedupe(maps.flatMap(m => cleanTasks(m.tasks)));
  const notes = maps.map((m, i) => `Part ${i + 1}: ${(m.notes ?? []).join('; ')}`).join('\n');
  try {
    const shape = withSummary ? `{"summaryEn":string,"summaryBn":string,"branchName":string,"tasks":${TASK_SHAPE}}` : `{"tasks":${TASK_SHAPE}}`;
    const o = await askJson(ctx, SYS,
      `Action items were extracted from consecutive parts of ONE meeting. Merge duplicates (same commitment caught twice, e.g. in overlapping parts) into one item. Keep every distinct task and its owner/due/ts. Never drop a distinct task.${withSummary ? ` Also write summaryEn and summaryBn (purpose, key points, decisions) and ${BRANCH} from the notes.` : ''}\n\nNOTES:\n${notes}\n\nTASKS:\n${JSON.stringify(all)}`,
      shape, 120000);
    const merged = dedupe(cleanTasks(o.tasks));
    return { ...o, tasks: merged.length >= all.length * 0.6 ? merged : all };   // safety net: never trust a lossy merge
  } catch (e) {
    if (withSummary) throw e;
    return { tasks: all };
  }
}

/* ---------- full-transcript analysis: the WHOLE transcript (EN + BN) goes to the model in one request ---------- */
const RULES_CORE = `ACTION ITEM RULES (recall matters more than brevity: a missed task is worse than a borderline one):
Capture EVERY: explicit commitment ("I'll...", "I will check"), assignment ("can you...", "X, please..."), group intention ("we need to", "let's", "we should"), follow-up or open question that needs an answer, decision that implies work, meeting/call to schedule, blocker to resolve, reminder, and anything someone agrees to "look into".
Each task is one clear, self-contained English sentence (no "that thing"); keep names, ticket ids, numbers and dates. owner = person if stated else "". due = stated date/time else "". ts = MM:SS of the source line ("" if unknown).
Do not merge different tasks. Do not invent tasks nobody mentioned. If the transcript comes in English and Bengali it is the SAME meeting: report each task once.`;
const COMPACT = '[{"t":string,"owner":string,"due":string,"ts":"MM:SS"}]';
const secs = (ts: string) => ts ? ts.split(':').reverse().reduce((a, v, i) => a + (parseFloat(v) || 0) * 60 ** i, 0) : Infinity;
const byTime = (l: RawTask[]) => l.map((t, i) => ({ t, i })).sort((a, b) => (secs(a.t.ts) - secs(b.t.ts)) || a.i - b.i).map(x => x.t);

/** Bengali versions are produced in small batches so no single response can run out of room. */
async function translateTasks(ctx: Ctx, tasks: RawTask[]) {
  const batches: RawTask[][] = [];
  for (let i = 0; i < tasks.length; i += 40) batches.push(tasks.slice(i, i + 40));
  await pool(batches, 3, async b => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const o = await askJson(ctx, 'You translate meeting action items accurately.',
          `Translate each action item into natural Bengali (বাংলা). Keep names, ticket ids, numbers and dates unchanged. Return exactly ${b.length} strings in the same order.\n${JSON.stringify(b.map(t => t.en))}`,
          '{"bn":string[]}', 120000);
        if (Array.isArray(o.bn) && o.bn.length === b.length) { b.forEach((t, i) => { t.bn = str(o.bn[i]) || t.en; }); return; }
      } catch { /* retry once, then keep the English text */ }
    }
  });
}

async function analyzeFull(ctx: Ctx, cfg: { thorough?: boolean }, full: string, withSummary: boolean) {
  const tasksFlow = async () => {
    const first = await askJson(ctx, SYS, `${RULES_CORE}\n\nTRANSCRIPT:\n${full}`, `{"tasks":${COMPACT}}`, 300000);
    let found = dedupe(cleanTasks(first.tasks));
    if (cfg.thorough !== false) {      // second look: only what the first pass missed
      const more = await askJson(ctx, SYS,
        `${RULES_CORE}\nBelow are action items ALREADY FOUND in this meeting. Re-read the whole transcript and list ONLY items that are missing (not covered by an existing item, even if worded differently). Return an empty list if nothing is missing.\n\nALREADY FOUND:\n${JSON.stringify(found.map(t => t.en))}\n\nTRANSCRIPT:\n${full}`,
        `{"tasks":${COMPACT}}`, 300000).catch(() => ({ tasks: [] }));
      found = dedupe([...found, ...cleanTasks(more.tasks)]);
    }
    found = byTime(found);
    await translateTasks(ctx, found);
    return found;
  };
  const summaryFlow = () => askJson(ctx, SYS,
    `Write a complete, faithful summary of this meeting from the WHOLE transcript below. Cover the purpose, the main topics discussed (in order), decisions made, open questions and risks. Do not invent anything. Length: 6-12 sentences, or short sections for a long meeting. Provide summaryEn and summaryBn, plus ${BRANCH}. The transcript may be given in English and Bengali: it is the SAME meeting.\n\nTRANSCRIPT:\n${full}`,
    '{"summaryEn":string,"summaryBn":string,"branchName":string}', 300000);
  const [tasks, sum] = await Promise.all([tasksFlow(), withSummary ? summaryFlow() : Promise.resolve({} as any)]);
  return { ...sum, tasks };
}

async function analyze(ctx: Ctx, en0: string, bn0: string, withSummary: boolean) {
  const en = str(en0), bn = str(bn0);
  if (!/\[\d\d:\d\d/.test(en + bn))     // no timestamped speech at all: nothing to extract
    return { tasks: [] as RawTask[], summaryEn: 'No audible speech was detected.', summaryBn: 'কোনো স্পষ্ট কথা শনাক্ত হয়নি।', branchName: '' };
  const cfg = ctx.cfg;
  const budget = cfg.contextChars || (cfg.kind === 'gemini' ? 400_000 : 80_000);
  const one = en || bn;
  const both = en && bn ? `=== ENGLISH TRANSCRIPT ===\n${en}\n\n=== BENGALI TRANSCRIPT (same meeting; may hold details the English one lacks) ===\n${bn}` : one;
  const full = both.length <= budget ? both : one.length <= budget ? one : null;
  if (full) {
    try { return await analyzeFull(ctx, cfg, full, withSummary); }
    catch (e) { if (!(e instanceof AIError && e.status === 422)) throw e; }   // output ran out: fall back to windows
  }
  return analyzeWindowed(ctx, one, withSummary);
}

/* ---------- public API used by the UI ---------- */

type Tasks = { tasksEn: Task[]; tasksBn: Task[] };

/** Live model discovery: the UI never depends on a hardcoded model list. */
export async function listModels(cfg0: Partial<AIConfig>, signal?: AbortSignal): Promise<string[]> {
  const cfg = resolveConfig({ ...cfg0, model: cfg0.model || 'probe' });
  return (await createProvider(cfg).listModels(signal)).sort();
}

export async function testConnection(cfg0: Partial<AIConfig>, signal?: AbortSignal) {
  const ctx = ctxOf(cfg0, signal), t0 = Date.now();
  await askJson(ctx, 'You are a health check.', 'Reply with ok=true.', '{"ok": boolean}', 20000);
  return { ok: true, latencyMs: Date.now() - t0 };
}

/** Transcribes one audio chunk (a model with native audio, or a Whisper-style STT endpoint). */
export async function transcribeChunk(
  cfg0: Partial<AIConfig>, audio: { blob: Blob; mimeType?: string }, segmentIndex: number, totalSegments: number, signal?: AbortSignal,
): Promise<{ bn: any[]; en: any[] }> {
  const ctx = ctxOf(cfg0, signal), p = createProvider(ctx.cfg);
  const out: any = await withResilience(ctx.cfg, m => p.json({
    system: 'You transcribe meetings accurately in Bengali and English. Never invent speech.',
    prompt: `Segment ${segmentIndex + 1}/${totalSegments}. Transcribe with speaker labels and MM:SS timestamps relative to this segment. Provide a Bengali version (bn) and an English version (en).`,
    schemaHint: '{"bn":[{"speaker":string,"text":string,"timestamp":"MM:SS"}],"en":[{"speaker":string,"text":string,"timestamp":"MM:SS"}]}',
    audio: { blob: audio.blob, mimeType: audio.mimeType ?? audio.blob.type ?? 'audio/wav' }, timeoutMs: 90000, signal,
  }, m));
  return { bn: out.bn ?? [], en: out.en ?? [] };
}

export async function analyzeTranscript(cfg0: Partial<AIConfig>, en: string, bn: string, signal?: AbortSignal) {
  const o = await analyze(ctxOf(cfg0, signal), en, bn, true);
  return { summaryBn: o.summaryBn ?? '', summaryEn: o.summaryEn ?? '', ...toApi(o.tasks), branchName: o.branchName || 'feature/meeting-branch' } as Tasks & { summaryBn: string; summaryEn: string; branchName: string };
}

/** "Find missed items": re-scans a stored transcript for tasks only. */
export async function extractTasks(cfg0: Partial<AIConfig>, en: string, bn: string, signal?: AbortSignal): Promise<Tasks> {
  return toApi((await analyze(ctxOf(cfg0, signal), en, bn, false)).tasks) as Tasks;
}

export async function regenerateBranch(cfg0: Partial<AIConfig>, summary: string, signal?: AbortSignal): Promise<string> {
  const o = await askJson(ctxOf(cfg0, signal), 'You name git branches.',
    `Suggest one git branch name (kebab-case, prefixed feature/ fix/ or chore/) for:\n${summary}`, '{"branchName":string}');
  return o.branchName || 'feature/meeting-branch';
}

export async function suggestTitle(cfg0: Partial<AIConfig>, summary: string, signal?: AbortSignal): Promise<string> {
  const o = await askJson(ctxOf(cfg0, signal), 'You write concise meeting titles.',
    `Write a clean 5-7 word title, no quotes, for:\n${summary}`, '{"title":string}');
  return String(o.title ?? '').replace(/["“”]/g, '').trim() || 'Untitled meeting';
}

/** Streams chat tokens. Model fallback only applies before the first token, so a stream never splices two models. */
export async function* chatStream(
  cfg0: Partial<AIConfig>, transcription: string, userMessage: string, history: ChatMessage[], signal?: AbortSignal,
): AsyncGenerator<string> {
  const { cfg } = ctxOf(cfg0, signal), p = createProvider(cfg);
  try {
    const { first, iter } = await withResilience(cfg, async m => {
      const iter = p.stream({
        system: `Answer using only this meeting transcript:\n${transcription}`,
        prompt: userMessage, history, timeoutMs: 120000, signal,
      }, m)[Symbol.asyncIterator]();
      return { first: await iter.next(), iter };
    });
    if (first.done) return;
    yield first.value;
    for (let n = await iter.next(); !n.done; n = await iter.next()) yield n.value;
  } catch (e) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');   // the UI treats this as a normal stop
    throw e;
  }
}
