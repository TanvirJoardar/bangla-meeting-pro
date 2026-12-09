import type { ChatMessage, MeetingAnalysis, TranscriptionPart } from '../types';
import { AudioChunk, formatTime, timestampToSeconds } from './audioUtils';
import { loadAIConfig } from '../ai/config';
import * as ai from '../ai/pipeline';

/* Thin wrappers: they read the saved provider settings and call the AI layer directly (no backend). */

export const formatTranscript = (l: TranscriptionPart[]) => l.map(p => `[${p.timestamp}] ${p.speaker}: ${p.text}`).join('\n');

const shift = (parts: TranscriptionPart[] = [], offset: number): TranscriptionPart[] =>
  parts.map(p => ({ ...p, timestamp: formatTime(timestampToSeconds(p.timestamp) + offset) }));

export async function analyzeMeetingAudioSegmented(
  chunks: AudioChunk[],
  onProgress: (pct: number, label: string) => void,
  signal?: AbortSignal,
): Promise<MeetingAnalysis> {
  const cfg = loadAIConfig();
  const bn: TranscriptionPart[] = [], en: TranscriptionPart[] = [];
  for (const [i, c] of chunks.entries()) {
    if (signal?.aborted) throw new Error('Cancelled');
    onProgress(Math.round((i / chunks.length) * 80), `Transcribing ${i + 1}/${chunks.length}`);
    const r = await ai.transcribeChunk(cfg, { blob: c.blob, mimeType: 'audio/wav' }, i, chunks.length, signal);
    bn.push(...shift(r.bn, c.startTimeOffset));
    en.push(...shift(r.en, c.startTimeOffset));
  }
  onProgress(90, 'Summarizing');
  // The WHOLE transcript in both languages goes to the model: nothing is pre-selected or truncated here.
  const a = await ai.analyzeTranscript(cfg, formatTranscript(en), formatTranscript(bn), signal);
  onProgress(100, 'Done');
  return { transcriptionBn: bn, transcriptionEn: en, ...a };
}

/** Streams chat tokens. Throws provider errors so the UI can show them. */
export const streamChat = (transcription: string, userMessage: string, history: ChatMessage[], signal?: AbortSignal) =>
  ai.chatStream(loadAIConfig(), transcription, userMessage, history, signal);

export const regenerateBranchName = (summary: string) => ai.regenerateBranch(loadAIConfig(), summary);
export const suggestMeetingTitle = (summary: string) => ai.suggestTitle(loadAIConfig(), summary);

/** Re-scan a stored transcript for action items only (used by "Find missed items"). */
export const extractTasks = (transcriptText: string, transcriptBn = '') => ai.extractTasks(loadAIConfig(), transcriptText, transcriptBn);
