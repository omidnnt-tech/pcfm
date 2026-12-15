import { useState, useEffect } from 'react';
import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  type: 'info' | 'success' | 'error';
}

export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div className="fixed bottom-5 left-5 z-[120] flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const icon =
          t.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : t.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
          );
        const borderClass =
          t.type === 'error'
            ? 'border-rose-500/40 bg-slate-900/95'
            : t.type === 'success'
            ? 'border-emerald-500/40 bg-slate-900/95'
            : 'border-slate-700 bg-slate-900/95';

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center justify-between gap-3 px-4 py-3 rounded-xl border ${borderClass} text-slate-100 shadow-2xl text-sm backdrop-blur-md`}
          >
            <div className="flex items-center gap-2.5">
              {icon}
              <span>{t.message}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="text-slate-400 hover:text-slate-200 p-0.5 rounded"
              aria-label="بستن"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export interface DialogRequest {
  kind: 'confirm' | 'prompt';
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  inputPlaceholder?: string;
  inputType?: 'text' | 'password';
  resolve: (value: string | boolean | null) => void;
}

export function ModalDialog({
  dialog,
  onClose,
}: {
  dialog: DialogRequest | null;
  onClose: () => void;
}) {
  const [inputVal, setInputVal] = useState('');

  useEffect(() => {
    setInputVal('');
  }, [dialog]);

  if (!dialog) return null;

  const handleConfirm = () => {
    if (dialog.kind === 'confirm') {
      dialog.resolve(true);
    } else {
      dialog.resolve(inputVal);
    }
    onClose();
  };

  const handleCancel = () => {
    dialog.resolve(dialog.kind === 'confirm' ? false : null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[110] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
        <h3 className="text-lg font-bold text-slate-100 mb-2">{dialog.title}</h3>
        <p className="text-sm text-slate-400 leading-relaxed mb-4">{dialog.message}</p>

        {dialog.kind === 'prompt' && (
          <input
            type={dialog.inputType || 'text'}
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder={dialog.inputPlaceholder || ''}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleConfirm();
              if (e.key === 'Escape') handleCancel();
            }}
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-teal-500 mb-5"
          />
        )}

        <div className="flex items-center justify-end gap-2.5 mt-2">
          <button
            type="button"
            onClick={handleCancel}
            className="px-4 py-2 rounded-xl text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors whitespace-nowrap"
          >
            {dialog.cancelLabel || 'انصراف'}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`px-4 py-2 rounded-xl text-sm font-semibold text-white transition-colors whitespace-nowrap ${
              dialog.danger
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-teal-600 hover:bg-teal-500'
            }`}
          >
            {dialog.confirmLabel || 'تایید'}
          </button>
        </div>
      </div>
    </div>
  );
}
