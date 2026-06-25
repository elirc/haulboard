import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './Toast.module.css';

type Tone = 'info' | 'error';
type ShowToast = (message: string, tone?: Tone) => void;

interface ToastItem {
  id: number;
  message: string;
  tone: Tone;
}

const VISIBLE_MS = 6000;
const ToastContext = createContext<ShowToast | null>(null);
let lastId = 0;

/**
 * Confirms something that already happened: `toast('Shipment cancelled')`. Errors stay
 * until they are dismissed. An error that belongs to a form or a list goes next to it.
 */
export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast() needs a ToastProvider above it');
  return show;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const show = useCallback<ShowToast>((message, tone = 'info') => {
    const id = ++lastId;
    setToasts((current) => [...current, { id, message, tone }]);
  }, []);
  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  return (
    <ToastContext value={show}>
      {children}
      {/* Always in the page: screen readers only announce changes to an area they know. */}
      <div className={styles.area} role="status">
        {toasts.map((toast) => (
          <Toast key={toast.id} {...toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext>
  );
}

function Toast({ id, message, tone, onDismiss }: ToastItem & { onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (tone === 'error') return;
    const timer = setTimeout(() => onDismiss(id), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [id, tone, onDismiss]);

  return (
    <div className={`${styles.toast} ${styles[tone]}`}>
      <p>{message}</p>
      <Button variant="quiet" onClick={() => onDismiss(id)}>
        Dismiss
      </Button>
    </div>
  );
}
