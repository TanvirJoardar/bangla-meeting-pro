import { useEffect, useRef, useState } from 'react';

interface Props { defaultTitle: string; onConfirm: (title: string) => void; onCancel: () => void }

export default function SaveModal({ defaultTitle, onConfirm, onCancel }: Props) {
  const [title, setTitle] = useState(defaultTitle);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.select(); }, []);
  const submit = () => onConfirm(title.trim() || defaultTitle);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-labelledby="save-title"
      onKeyDown={e => e.key === 'Escape' && onCancel()}>
      <div className="w-full max-w-md card p-6 shadow-xl">
        <h2 id="save-title" className="text-lg font-bold">Name this meeting · মিটিংয়ের নাম দিন</h2>
        <input ref={input} autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()}
          className="mt-4 w-full rounded-xl border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        <div className="mt-5 flex justify-end gap-3">
          <button onClick={onCancel} className="rounded-xl px-4 py-2 font-semibold text-slate-600 hover:bg-slate-100">Save without analysis</button>
          <button onClick={submit} className="rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700">Analyze</button>
        </div>
      </div>
    </div>
  );
}
