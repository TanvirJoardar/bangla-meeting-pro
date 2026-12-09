export interface TranscriptionPart { speaker: string; text: string; timestamp: string }
export interface Task { text: string; completed: boolean; owner?: string; due?: string; timestamp?: string }
export interface ChatMessage { role: 'user' | 'model'; text: string }

export interface MeetingAnalysis {
  transcriptionBn: TranscriptionPart[];
  transcriptionEn: TranscriptionPart[];
  summaryBn: string;
  summaryEn: string;
  tasksBn: Task[];
  tasksEn: Task[];
  branchName?: string;
  chatHistory?: ChatMessage[];
}

export type RecordStatus = 'processing' | 'completed' | 'failed';
export type MediaKind = 'audio' | 'video';

export interface MeetingRecord {
  id: string;                 // Date.now().toString()
  date: string;               // display string (Date.toLocaleString())
  createdAt?: number;         // epoch ms: used for sorting and the date editor
  title: string;
  duration: string;           // MM:SS or HH:MM:SS
  analysis?: MeetingAnalysis;
  mediaType: MediaKind;
  status: RecordStatus;
  source?: 'record' | 'import';
  error?: string;             // last failure reason, shown with "Retry"
}

export type View = 'home' | 'history' | 'settings' | 'import';
export type ScreenResolution = '720p' | '1080p' | '1440p' | '4k';
export type FrameRate = 15 | 30 | 60;

/** AI provider/model config lives separately (components/AIProviderSettings.tsx): no model names here. */
export interface AppSettings {
  selectedMicId: string;
  enableScreenAudio: boolean;
  enableMicAudio: boolean;
  enableNoiseCancellation: boolean;
  screenResolution: ScreenResolution;
  frameRate: FrameRate;
}

export const DEFAULT_SETTINGS: AppSettings = {
  selectedMicId: 'default',
  enableScreenAudio: true,
  enableMicAudio: true,
  enableNoiseCancellation: true,
  screenResolution: '1080p',
  frameRate: 30,
};
