import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { DiagnosticButton, reportInterfaceError } from './DiagnosticReport';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

type ToastKind = 'info' | 'success' | 'error';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const ToastContext = createContext<(message: string, kind?: ToastKind) => void>(() => undefined);

export function useToast(): (message: string, kind?: ToastKind) => void {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    if (kind === 'error') reportInterfaceError('notice');
    const id = ++seq.current;
    setItems((list) => [...list.slice(-3), { id, kind, message }]);
    window.setTimeout(
      () => setItems((list) => list.filter((t) => t.id !== id)),
      kind === 'error' ? 7000 : 4000,
    );
  }, []);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {items.map((item) => (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <span className="toast-icon">
              {item.kind === 'success' ? (
                <CheckCircle2 size={17} />
              ) : item.kind === 'error' ? (
                <AlertTriangle size={17} />
              ) : (
                <Info size={17} />
              )}
            </span>
            <span className="toast-text">{item.message}</span>
            {item.kind === 'error' && <DiagnosticButton className="toast-diagnostics" short />}
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => setItems((list) => list.filter((t) => t.id !== item.id))}
            >
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
