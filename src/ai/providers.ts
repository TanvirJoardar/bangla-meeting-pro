import { AIConfig, AIError, AIProvider, JsonRequest, TextRequest } from './types';

/* ---------- shared helpers ---------- */

export function safeParseJson(raw: string): unknown {
  const t = raw.replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(t); } catch {
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new AIError('Model returned invalid JSON', 502);
  }
}

const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** Aborts when ANY of the signals aborts (AbortSignal.any with a fallback for older browsers). */
function anySignal(signals: (AbortSignal | undefined)[]): AbortSignal {
  const list = signals.filter(Boolean) as AbortSignal[];
  if ('any' in AbortSignal) return (AbortSignal as any).any(list);
  const c = new AbortController();
  for (const s of list) { if (s.aborted) c.abort(); else s.addEventListener('abort', () => c.abort(), { once: true }); }
  return c.signal;
}

async function http(url: string, init: RequestInit & { timeoutMs: number; signal?: AbortSignal }): Promise<Response> {
  const { timeoutMs, signal, ...rest } = init;
  try {
    const res = await fetch(url, { ...rest, signal: anySignal([AbortSignal.timeout(timeoutMs), signal]) });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new AIError(`Provider ${res.status}: ${body}`, res.status);
    }
    return res;
  } catch (e: any) {
    if (e instanceof AIError) throw e;
    if (signal?.aborted) throw new AIError('Cancelled', 499);
    if (e?.name === 'TimeoutError') throw new AIError('Provider timed out', 504);
    throw new AIError(`Cannot reach the provider (${e?.message ?? e}). Check the URL and your connection, and that the provider allows browser requests (CORS).`, 503);
  }
}

async function* sse(res: Response): AsyncIterable<string> {
  const reader = res.body!.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const l of lines) if (l.startsWith('data:')) {
      const d = l.slice(5).trim();
      if (d && d !== '[DONE]') yield d;
    }
  }
}

/* ---------- Google Gemini (plain REST: no SDK to keep upgrading) ---------- */

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';

function gemini(cfg: AIConfig): AIProvider {
  const h = { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey ?? '' };
  const body = (r: TextRequest | JsonRequest, extra: object = {}) => ({
    systemInstruction: { parts: [{ text: r.system }] },
    ...extra,
  });
  return {
    async listModels(signal?: AbortSignal) {
      const res = await http(`${GEMINI}/models?pageSize=200`, { headers: h, timeoutMs: 15000, signal });
      const j: any = await res.json();
      return (j.models ?? [])
        .filter((m: any) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m: any) => String(m.name).replace(/^models\//, ''));
    },
    async json(r, model) {
      const parts: any[] = [{ text: `${r.prompt}\n\nReturn ONLY JSON shaped like:\n${r.schemaHint}` }];
      if (r.audio) parts.unshift({ inlineData: { mimeType: r.audio.mimeType, data: await blobToBase64(r.audio.blob) } });
      const res = await http(`${GEMINI}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: h, timeoutMs: r.timeoutMs, signal: r.signal,
        body: JSON.stringify(body(r, {
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json' },
        })),
      });
      const j: any = await res.json();
      if (j.candidates?.[0]?.finishReason === 'MAX_TOKENS') throw new AIError('Response was cut off (too long)', 422);
      return safeParseJson(j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '');
    },
    async *stream(r, model) {
      const contents = [...(r.history ?? []), { role: 'user' as const, text: r.prompt }]
        .map(t => ({ role: t.role, parts: [{ text: t.text }] }));
      const res = await http(`${GEMINI}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: h, timeoutMs: r.timeoutMs, signal: r.signal, body: JSON.stringify(body(r, { contents })),
      });
      for await (const d of sse(res)) {
        const t = JSON.parse(d).candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('');
        if (t) yield t;
      }
    },
  };
}

/* ---------- OpenAI-compatible (OpenAI, OpenRouter, Groq, Together, Ollama, LM Studio, vLLM...) ---------- */

function openaiCompatible(cfg: AIConfig): AIProvider {
  const base = (cfg.baseUrl ?? '').replace(/\/+$/, '');
  const auth: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) auth.Authorization = `Bearer ${cfg.apiKey}`;
  const msgs = (r: TextRequest | JsonRequest, hist: any[] = []) =>
    [{ role: 'system', content: r.system }, ...hist, { role: 'user', content: r.prompt }];

  async function transcribe(a: NonNullable<JsonRequest['audio']>, timeoutMs: number, signal?: AbortSignal) {
    const fd = new FormData();
    fd.append('file', a.blob, 'chunk.wav');
    fd.append('model', cfg.sttModel || 'whisper-1');
    fd.append('response_format', 'verbose_json');
    const { 'Content-Type': _, ...hdr } = auth;
    const j: any = await (await http(`${base}/audio/transcriptions`, { method: 'POST', headers: hdr, body: fd, timeoutMs, signal })).json();
    const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    return j.segments?.length ? j.segments.map((s: any) => `[${mmss(s.start)}] ${s.text.trim()}`).join('\n') : j.text ?? '';
  }

  return {
    async listModels(signal?: AbortSignal) {
      const j: any = await (await http(`${base}/models`, { headers: auth, timeoutMs: 15000, signal })).json();
      return (j.data ?? j.models ?? []).map((m: any) => m.id ?? m.name).filter(Boolean);
    },
    async json(r, model) {
      let prompt = r.prompt;
      if (r.audio) prompt = `Transcript of the audio (timestamps relative to chunk start):\n${await transcribe(r.audio, r.timeoutMs, r.signal)}\n\n${prompt}`;
      const res = await http(`${base}/chat/completions`, {
        method: 'POST', headers: auth, timeoutMs: r.timeoutMs, signal: r.signal,
        body: JSON.stringify({
          model, response_format: { type: 'json_object' },
          messages: msgs({ ...r, prompt: `${prompt}\n\nReturn ONLY JSON shaped like:\n${r.schemaHint}` }),
        }),
      });
      const j: any = await res.json();
      if (j.choices?.[0]?.finish_reason === 'length') throw new AIError('Response was cut off (too long)', 422);
      return safeParseJson(j.choices?.[0]?.message?.content ?? '');
    },
    async *stream(r, model) {
      const hist = (r.history ?? []).map(t => ({ role: t.role === 'model' ? 'assistant' : 'user', content: t.text }));
      const res = await http(`${base}/chat/completions`, {
        method: 'POST', headers: auth, timeoutMs: r.timeoutMs, signal: r.signal,
        body: JSON.stringify({ model, stream: true, messages: msgs(r, hist) }),
      });
      for await (const d of sse(res)) {
        const t = JSON.parse(d).choices?.[0]?.delta?.content;
        if (t) yield t;
      }
    },
  };
}

/* ---------- registry & config resolution ---------- */

export function createProvider(cfg: AIConfig): AIProvider {
  return cfg.kind === 'gemini' ? gemini(cfg) : openaiCompatible(cfg);
}

/** Merge client-sent config with server env fallback; validate URL. Keys are never logged. */
export function resolveConfig(input: Partial<AIConfig> | undefined): AIConfig {
  const c = { ...(input ?? {}) } as AIConfig;
  if (!c.kind) c.kind = 'gemini';
  if (c.kind === 'gemini' && !c.apiKey) throw new AIError('Add your Google AI Studio API key in Settings.', 400);
  if (c.kind === 'openai-compatible') {
    try {
      const u = new URL(c.baseUrl ?? '');
      if (!/^https?:$/.test(u.protocol)) throw 0;
      if (typeof location !== 'undefined' && location.protocol === 'https:' && u.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname))
        throw new AIError('Browsers block http:// endpoints from an https:// page. Use an https:// URL, or localhost.', 400);
    } catch (e) { throw e instanceof AIError ? e : new AIError('Invalid base URL', 400); }
  }
  if (!c.model) throw new AIError('No model selected', 400);
  return c;
}

/* ---------- resilience: fallback chain + circuit breaker, provider-agnostic ---------- */

const cooldown = new Map<string, number>();

export async function withResilience<T>(cfg: AIConfig, fn: (model: string) => Promise<T>): Promise<T> {
  const chain = [...new Set([cfg.model, ...(cfg.fallbackModels ?? [])])];
  const id = (m: string) => `${cfg.kind}|${cfg.baseUrl ?? ''}|${m}`;
  const now = Date.now();
  const live = chain.filter(m => (cooldown.get(id(m)) ?? 0) < now);
  let last: unknown;
  for (const [i, m] of (live.length ? live : chain).entries()) {
    const isLast = i === (live.length ? live : chain).length - 1;
    for (let attempt = 0; attempt < (isLast ? 3 : 1); attempt++) {
      try { return await fn(m); } catch (e) {
        last = e;
        if (e instanceof AIError && e.fatal) throw e;
        const quota = e instanceof AIError && e.status === 429;
        cooldown.set(id(m), Date.now() + (quota ? 15 : 2) * 60_000);
        await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
      }
    }
  }
  throw last instanceof Error ? last : new AIError('All models failed', 502);
}
