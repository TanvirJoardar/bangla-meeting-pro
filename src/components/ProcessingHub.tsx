import { useEffect, useState } from 'react';
import { Icon } from './ui';

const TIPS = [
  'Long meetings are split at natural pauses so no sentence is cut in half.',
  'Click any timestamp in the transcript to jump to that moment in the recording.',
  'Rename a speaker once and it updates the transcript, summary and action items.',
  'Your recording stays on this device. Only text and audio chunks reach your AI provider.',
];
const STEPS = ['Capture', 'Name', 'Analyze'];

export default function ProcessingHub({ job, onCancel }: { job: { pct: number; label: string }; onCancel: () => void }) {
  const [tip, setTip] = useState(0);
  useEffect(() => { const t = setInterval(() => setTip(i => (i + 1) % TIPS.length), 5000); return () => clearInterval(t); }, []);
  return (
    <div role="status" className="card p-5">
      <ol className="mb-4 flex items-center gap-3 text-sm font-semibold">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs ${i < 2 ? 'bg-blue-600 text-white' : 'border-2 border-blue-600'}`}>
              {i < 2 ? <Icon name="check" className="h-3.5 w-3.5" /> : <span className="h-2 w-2 animate-pulse rounded-full bg-blue-600" />}
            </span>
            <span className={i < 2 ? 'text-slate-500' : ''}>{s}</span>
            {i < 2 && <span className="h-px w-8 bg-slate-300" />}
          </li>
        ))}
      </ol>
      <div className="flex justify-between text-sm"><span className="font-semibold">{job.label}</span><span className="tabular-nums text-slate-500">{job.pct}%</span></div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600 transition-all duration-500" style={{ width: `${job.pct}%` }} /></div>
      <div className="mt-3 flex items-start justify-between gap-4 text-xs text-slate-500">
        <p className="min-h-8">{TIPS[tip]}</p>
        <button onClick={onCancel} className="shrink-0 font-semibold text-red-600 hover:underline">Cancel</button>
      </div>
    </div>
  );
}
