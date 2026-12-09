interface Props { title: string; message: string; confirmLabel?: string; onConfirm: () => void; onCancel: () => void }
export default function ConfirmModal({ title, message, confirmLabel = 'Confirm', onConfirm, onCancel }: Props) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="alertdialog" aria-modal="true" aria-labelledby="cm-t"
      onKeyDown={e => e.key === 'Escape' && onCancel()}>
      <div className="w-full max-w-sm card p-6 shadow-xl">
        <h2 id="cm-t" className="text-lg font-bold">{title}</h2>
        <p className="mt-2 text-sm text-slate-600">{message}</p>
        <div className="mt-5 flex justify-end gap-3">
          <button autoFocus onClick={onCancel} className="rounded-xl px-4 py-2 font-semibold hover:bg-slate-100">Cancel</button>
          <button onClick={onConfirm} className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700">{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
