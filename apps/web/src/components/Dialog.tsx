import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';
import styles from './Dialog.module.css';

interface DialogProps {
  title: string;
  /**
   * What people have to know before they answer. Screen readers read it out when the
   * dialog opens. They skip the rest, because the focus goes to the first field or button.
   */
  description?: ReactNode;
  children?: ReactNode;
  /** The button that does the work. Give a form in the dialog an `id` and the button `form={id}`. */
  action?: ReactNode;
  /** Text of the button that closes the dialog. */
  closeLabel?: string;
  /** Work is under way: the dialog stays open, so that people see how it ends. */
  busy?: boolean;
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
export function Dialog({
  title,
  description,
  children,
  action,
  closeLabel = 'Cancel',
  busy = false,
  onClose,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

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
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      // Escape closes the element first and reports it here. React's own clean-up does
      // too, but by then the dialog is gone, or open again in strict mode.
      onClose={(event) => {
        if (event.currentTarget.open) return;
        // Browsers let a second Escape through.
        if (busy) event.currentTarget.showModal();
        else onClose();
      }}
    >
      <h2 className={styles.title} id={titleId}>
        {title}
      </h2>
      <div className={styles.body}>
        {description && (
          <div className={styles.description} id={descriptionId}>
            {description}
          </div>
        )}
        {children}
      </div>
      <div className={styles.buttons}>
        <Button disabled={busy} onClick={onClose}>
          {closeLabel}
        </Button>
        {action}
      </div>
    </dialog>
  );
}
