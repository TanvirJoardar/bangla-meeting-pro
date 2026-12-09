export type ProviderKind = 'gemini' | 'openai-compatible';

/** Everything is data: no model name or URL is hardcoded in logic. */
export interface AIConfig {
  kind: ProviderKind;
  baseUrl?: string;        // openai-compatible only (OpenAI, OpenRouter, Groq, Ollama, LM Studio...)
  apiKey?: string;         // optional for local servers
  model: string;           // free text, discovered via listModels()
  fallbackModels?: string[];
  sttModel?: string;       // speech-to-text model for providers without native audio
  rememberKey?: boolean;   // false: keep the API key for this tab only (sessionStorage)
  contextChars?: number;   // max transcript size sent in ONE request (default depends on provider)
  thorough?: boolean;      // extra pass that hunts for missed action items (default true)
}

export interface ChatTurn { role: 'user' | 'model'; text: string }

export interface JsonRequest {
  system: string;
  prompt: string;
  schemaHint: string;      // JSON shape described in plain text; works on every model
  audio?: { blob: Blob; mimeType: string };
  timeoutMs: number;
  signal?: AbortSignal;    // lets the UI cancel an in-flight request
}

export interface TextRequest {
  system: string;
  prompt: string;
  history?: ChatTurn[];
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface AIProvider {
  listModels(signal?: AbortSignal): Promise<string[]>;
  json(req: JsonRequest, model: string): Promise<unknown>;
  stream(req: TextRequest, model: string): AsyncIterable<string>;
}

export class AIError extends Error {
  constructor(message: string, public status = 500) { super(message); }
  get fatal() { return [400, 401, 403, 404, 422, 499].includes(this.status); }
}
