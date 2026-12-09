import { useRef, useState } from 'react';
import { Icon } from './ui';

export default function ImportSession({ onFile }: { onFile: (file: File) => void }) {
  const [over, setOver] = useState(false);
  const [err, setErr] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const pick = (f?: File) => {
    if (!f) return;
    if (!/^(audio|video)\//.test(f.type)) return setErr('That file is not audio or video. Choose an MP3, WAV, M4A, MP4 or WebM file. অডিও বা ভিডিও ফাইল দিন।');
    setErr(''); onFile(f);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-3">
      <h1 className="font-reading text-3xl font-semibold tracking-tight">Import a recording</h1>
      <div role="button" tabIndex={0} aria-label="Choose or drop an audio or video file"
        onClick={() => input.current?.click()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files[0]); }}
        className={`card cursor-pointer border-2 border-dashed p-14 text-center transition-colors ${over ? 'border-blue-500 bg-blue-50' : 'hover:border-blue-400'}`}>
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-blue-50 text-blue-700"><Icon name="upload" className="h-6 w-6" /></span>
        <p className="mt-4 text-lg font-bold">Drop a recording here, or browse</p>
        <p className="mt-1 text-sm text-slate-500">MP3, WAV, M4A, MP4 and WebM work. ফাইল ড্রপ করুন বা বেছে নিন।</p>
        <input ref={input} type="file" accept="audio/*,video/*" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {err && <p role="alert" className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
