import type { MeetingRecord } from '../types';
import { timestampToSeconds } from '../services/audioUtils';
import { Icon, type IconName } from './ui';

export function Headline({ records }: { records: MeetingRecord[] }) {
  const open = records.reduce((n, r) => n + (r.analysis?.tasksEn ?? []).filter(t => !t.completed).length, 0);
  const secs = records.reduce((n, r) => n + timestampToSeconds(r.duration), 0);
  const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60), n = records.length;
  return (
    <div>
      <h1 className="font-reading text-3xl font-semibold tracking-tight sm:text-4xl">
        {n ? `${n} ${n === 1 ? 'meeting' : 'meetings'} captured. ${open ? `${open} action ${open === 1 ? 'item' : 'items'} still open.` : 'No open action items.'}` : 'Record or import your first meeting.'}
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        {n ? `${h ? `${h} h ` : ''}${m} min recorded in total. Everything is stored on this device.` : 'You get a Bengali and English transcript, a summary and action items.'}
      </p>
    </div>
  );
}

const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'cut', title: 'Splits at natural pauses', body: 'Long meetings are cut where people stop talking, so no sentence is broken and timestamps stay exact.' },
  { icon: 'database', title: 'Stays in your browser', body: 'Recordings and notes live on this device. Only audio chunks and text go to the AI provider you choose.' },
  { icon: 'languages', title: 'Reads both languages', body: 'Transcript, summary and action items arrive in Bengali and English together. বাংলা ও ইংরেজি একসাথে।' },
];

export function Guide() {
  return (
    <section aria-label="How it works" className="card grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {STEPS.map(s => (
        <div key={s.title} className="p-5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-50 text-blue-700"><Icon name={s.icon} /></span>
          <h3 className="mt-3 text-sm font-bold">{s.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-slate-500">{s.body}</p>
        </div>
      ))}
    </section>
  );
}
