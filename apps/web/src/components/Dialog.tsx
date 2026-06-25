import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './Dialog.module.css';

interface DialogProps {
  title: string;
  children: ReactNode;
  /** The button that does the work. Give a form in the dialog an `id` and the button `form={id}`. */
  action?: ReactNode;
  /** Text of the button that closes the dialog. */
  closeLabel?: string;
  /** Called for the close button and for Escape. Stop rendering the dialog here. */
  onClose: () => void;
}

/**
 * A question or a short form that has to be answered before going on. Render it only
 * while it is open:
 *
 *     {confirming && <Dialog title="Cancel this shipment?" ... />}
 *
 * The browser keeps the focus inside and gives it back when the dialog closes.
 */
export function Dialog({ title, children, action, closeLabel = 'Cancel', onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // A layout effect cleans up while the element is still in the page. Closing it later
  // than that would lose the focus.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={titleId}
      // Escape closes the element first and reports it here. React's own clean-up does
      // too, but by then the dialog is gone, or open again in strict mode.
      onClose={(event) => {
        if (!event.currentTarget.open) onClose();
      }}
    >
      <h2 className={styles.title} id={titleId}>
        {title}
      </h2>
      <div className={styles.body}>{children}</div>
      <div className={styles.buttons}>
        <Button onClick={onClose}>{closeLabel}</Button>
        {action}
      </div>
    </dialog>
  );
}
