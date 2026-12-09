export default function ImportSuccessModal({ added, skipped, onClose }: { added: number; skipped: number; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="dialog" aria-modal="true" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div className="w-full max-w-sm card p-6 text-center shadow-xl">
        <h2 className="text-lg font-bold">Archive restored · রিস্টোর সম্পন্ন</h2>
        <p className="mt-3 text-sm text-slate-600">{added} meeting(s) added, {skipped} already existed.</p>
        <button autoFocus onClick={onClose} className="mt-5 rounded-xl bg-blue-600 px-5 py-2 font-semibold text-white">Done</button>
      </div>
    </div>
  );
}
