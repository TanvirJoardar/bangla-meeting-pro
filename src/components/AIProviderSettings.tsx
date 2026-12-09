import { useEffect, useState } from 'react';
import type { AIConfig } from '../ai/types';
import { loadAIConfig, saveAIConfig } from '../ai/config';
import { listModels, testConnection } from '../ai/pipeline';

/** Presets are plain data: edit a URL in the UI if a vendor changes it. No code release needed. */
const PRESETS: { id: string; label: string; cfg: Omit<AIConfig, 'model'>; hint: string }[] = [
  { id: 'gemini', label: 'Google AI Studio (Gemini)', cfg: { kind: 'gemini' }, hint: 'Free key at aistudio.google.com' },
  { id: 'openai', label: 'OpenAI (ChatGPT API)', cfg: { kind: 'openai-compatible', baseUrl: 'https://api.openai.com/v1' }, hint: 'Needs paid API key' },
  { id: 'openrouter', label: 'OpenRouter (many free models)', cfg: { kind: 'openai-compatible', baseUrl: 'https://openrouter.ai/api/v1' }, hint: 'Pick models ending in :free' },
  { id: 'groq', label: 'Groq (fast, free tier)', cfg: { kind: 'openai-compatible', baseUrl: 'https://api.groq.com/openai/v1', sttModel: '' }, hint: 'Supports Whisper transcription' },
  { id: 'ollama', label: 'Ollama (local)', cfg: { kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1' }, hint: 'No key. Start Ollama with OLLAMA_ORIGINS set to this site so the browser may call it' },
  { id: 'lmstudio', label: 'LM Studio (local)', cfg: { kind: 'openai-compatible', baseUrl: 'http://localhost:1234/v1' }, hint: 'No key. Turn on CORS in the LM Studio server settings' },
  { id: 'custom', label: 'Custom OpenAI-compatible', cfg: { kind: 'openai-compatible', baseUrl: '' }, hint: 'Any /v1/chat/completions server' },
];

type Status = { type: 'idle' | 'busy' | 'ok' | 'err'; msg?: string };

export default function AIProviderSettings() {
  const [cfg, setCfg] = useState<AIConfig>(loadAIConfig);
  const [models, setModels] = useState<string[]>([]);
  const [status, setStatus] = useState<Status>({ type: 'idle' });
  const [preset, setPreset] = useState(() => PRESETS.find(p => p.cfg.baseUrl === cfg.baseUrl && p.cfg.kind === cfg.kind)?.id ?? 'gemini');

  useEffect(() => saveAIConfig(cfg), [cfg]);
  const patch = (p: Partial<AIConfig>) => setCfg(c => ({ ...c, ...p }));

  const call = async (what: 'models' | 'test') => {
    setStatus({ type: 'busy' });
    try {
      if (what === 'models') { const m = await listModels(cfg); setModels(m); setStatus({ type: 'ok', msg: `${m.length} models found` }); }
      else { const r = await testConnection(cfg); setStatus({ type: 'ok', msg: `Connected (${r.latencyMs} ms)` }); }
    } catch (e: any) { setStatus({ type: 'err', msg: e.message }); }
  };

  const choose = (id: string) => {
    const p = PRESETS.find(x => x.id === id)!;
    setPreset(id); setModels([]); setStatus({ type: 'idle' });
    setCfg({ ...p.cfg, model: '', apiKey: '' });
  };

  const field = 'w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';
  const p = PRESETS.find(x => x.id === preset)!;
  const needsKey = !['ollama', 'lmstudio'].includes(preset);

  return (
    <section className="space-y-4 card p-6">
      <h2 className="text-lg font-bold">AI Provider · এআই প্রোভাইডার</h2>
      <label className="block text-sm font-medium">Provider
        <select className={field} value={preset} onChange={e => choose(e.target.value)}>
          {PRESETS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
        <span className="text-xs text-slate-500">{p.hint}</span>
      </label>

      {cfg.kind === 'openai-compatible' && (
        <label className="block text-sm font-medium">Base URL
          <input className={field} value={cfg.baseUrl ?? ''} onChange={e => patch({ baseUrl: e.target.value })} placeholder="https://host/v1" />
        </label>
      )}

      {needsKey && (
        <label className="block text-sm font-medium">API Key
          <input className={field} type="password" autoComplete="off" value={cfg.apiKey ?? ''} onChange={e => patch({ apiKey: e.target.value })}
            placeholder={cfg.kind === 'gemini' ? 'AIza…' : 'sk-…'} />
          <span className="text-xs text-slate-500">Sent straight from your browser to the provider. There is no server in between.</span>
        </label>
      )}
      {needsKey && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cfg.rememberKey !== false} onChange={e => patch({ rememberKey: e.target.checked })} />
          Remember the key on this device (otherwise it is forgotten when you close the tab)
        </label>
      )}

      <label className="block text-sm font-medium">Model
        <input className={field} list="ai-models" value={cfg.model} onChange={e => patch({ model: e.target.value })} placeholder="Type a name or click “Load models”" />
        <datalist id="ai-models">{models.map(m => <option key={m} value={m} />)}</datalist>
      </label>

      <label className="block text-sm font-medium">Fallback models (comma separated, optional)
        <input className={field} value={(cfg.fallbackModels ?? []).join(', ')}
          onChange={e => patch({ fallbackModels: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} />
      </label>

      {cfg.kind === 'openai-compatible' && (
        <label className="block text-sm font-medium">Speech-to-text model (for audio files)
          <input className={field} value={cfg.sttModel ?? ''} onChange={e => patch({ sttModel: e.target.value })} placeholder="whisper-1 / whisper-large-v3" />
          <span className="text-xs text-slate-500">Gemini hears audio natively. Other providers need a Whisper-style endpoint.</span>
        </label>
      )}

      <label className="block text-sm font-medium">Max transcript size per request (characters)
        <input className={field} type="number" min={5000} step={1000} value={cfg.contextChars ?? ''} placeholder={cfg.kind === 'gemini' ? '400000 (default)' : '80000 (default)'}
          onChange={e => patch({ contextChars: e.target.value ? Number(e.target.value) : undefined })} />
        <span className="text-xs text-slate-500">The whole transcript (English + Bengali) is sent in one request when it fits. Longer meetings are split into parts. Lower this for small local models.</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={cfg.thorough !== false} onChange={e => patch({ thorough: e.target.checked })} />
        Thorough action-item scan (an extra pass that looks for anything missed)
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => call('models')} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold hover:bg-slate-200">Load models</button>
        <button onClick={() => call('test')} disabled={!cfg.model} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Test connection</button>
        <span role="status" className={`text-sm ${status.type === 'err' ? 'text-red-600' : status.type === 'ok' ? 'text-emerald-600' : 'text-slate-500'}`}>
          {status.type === 'busy' ? 'Working…' : status.msg}
        </span>
      </div>
    </section>
  );
}
