import type { AIConfig } from './types';

const KEY = 'meeting_ai_config';
const KEY_SESSION = 'meeting_ai_key';
const DEFAULT: AIConfig = { kind: 'gemini', model: '' };

/** Loads the saved provider config. A key saved "for this tab only" lives in sessionStorage. */
export function loadAIConfig(): AIConfig {
  try {
    const c = { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || '{}') } as AIConfig;
    if (c.rememberKey === false) c.apiKey = sessionStorage.getItem(KEY_SESSION) ?? '';
    return c;
  } catch { return { ...DEFAULT }; }
}

export function saveAIConfig(c: AIConfig) {
  try {
    if (c.rememberKey === false) {
      sessionStorage.setItem(KEY_SESSION, c.apiKey ?? '');
      localStorage.setItem(KEY, JSON.stringify({ ...c, apiKey: undefined }));
    } else {
      sessionStorage.removeItem(KEY_SESSION);
      localStorage.setItem(KEY, JSON.stringify(c));
    }
  } catch { /* private mode / storage disabled: settings just won't persist */ }
}
