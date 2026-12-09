# Bangla Meeting Pro

Record or import a meeting and get a bilingual (Bengali + English) transcript, summary and action items.
**Frontend only:** a static React app. There is no server, so it deploys anywhere that hosts static files.

- Audio is recorded, decoded and split **in your browser**.
- Meetings are stored **in your browser** (IndexedDB for media, localStorage for notes).
- AI requests go **directly from the browser to the provider you choose**. Nothing passes through this site.

## Run locally
```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # outputs ./dist
npm run preview      # serve the production build
npm run typecheck
```

## Deploy to Vercel
1. Push this folder to a GitHub repo.
2. In Vercel: **Add New > Project**, import the repo. Vercel detects **Vite** (settings come from `vercel.json`).
3. Click **Deploy**. No environment variables are needed.

Or with the CLI: `npm i -g vercel && vercel --prod`.

The same `dist/` folder also works on Netlify, Cloudflare Pages, GitHub Pages (root path) or any static host.

## Choosing an AI provider
Open **Settings > AI Provider**. Pick a provider, paste your key, click **Load models**, choose a model, then **Test connection**.
Model names and URLs are data you can edit, so vendor renames never need a code change.

| Provider | Works from a browser? | Notes |
|---|---|---|
| Google AI Studio (Gemini) | Yes | Hears audio natively. Free key at aistudio.google.com |
| OpenAI | Yes | Audio uses a Whisper model (set "Speech-to-text model") |
| OpenRouter | Yes | Many free models; audio needs a separate STT endpoint |
| Groq | Yes | Whisper available |
| Ollama (local) | Yes, with a setting | Start with `OLLAMA_ORIGINS="https://your-site.vercel.app"` (or `*`). Audio needs a Whisper-capable server |
| LM Studio (local) | Yes, with a setting | Turn on CORS in the server settings |
| Any OpenAI-compatible URL | If it sends CORS headers | |

Rules the browser enforces (not this app):
- A page on `https://` cannot call a plain `http://` URL, except `http://localhost`. Use an `https://` endpoint for remote servers.
- Local servers (`localhost`) are reachable only from the same computer.

## Keys and privacy
- Your API key is stored **only in your browser** and sent only to your chosen provider. It is never sent to the site's host.
- Untick **Remember the key on this device** on shared computers: the key is then kept for the tab only.
- Anyone using the deployed site brings their own key. **Do not bake a key into the build** (a `VITE_` variable would be public).
- Restrict a Gemini key to your site's address (HTTP referrer restriction in Google AI Studio / Cloud Console) and set a spending limit on paid keys.

## Good to know
- Keep the tab open while an analysis runs (a long meeting can take minutes). Cancel is available at any time.
- Notes live in localStorage (about 5 MB limit). Use **Settings > Download archive** to back up, and to move meetings between browsers.
- Screen and microphone capture require HTTPS (Vercel provides it) and a user click.

## Project layout
```
index.html            app shell
public/               static files (favicon)
vercel.json           build settings, caching and security headers
src/
  main.tsx, App.tsx   entry and app state
  ai/                 provider adapters, resilience, analysis pipeline, saved config
  components/         UI screens and dialogs
  services/           audio splitting, IndexedDB, downloads, theme
  index.css, brand.ts design tokens and white-label name/logo
```
