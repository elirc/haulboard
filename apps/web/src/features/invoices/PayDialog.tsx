import {
  IDEMPOTENCY_KEY_HEADER,
  TEST_CARDS,
  type InvoiceView,
  type PayInvoiceInput,
  type PaymentView,
} from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api, RequestError } from '../../api/client';
import { Button, Dialog, FormError, SelectField, TextField } from '../../components';
import { formatMoney } from '../../format';
import { payableCents } from './amounts';
import styles from './PayDialog.module.css';

const CARD_OPTIONS = TEST_CARDS.map(({ token, label }) => ({ value: token, label }));

interface PayDialogProps {
  invoice: InvoiceView;
  onClose: () => void;
}

/** One payment. The key makes sure that it stays one, however often we send it. */
interface Attempt {
  key: string;
  input: PayInvoiceInput;
}

export function PayDialog({ invoice, onClose }: PayDialogProps) {
  const formId = useId();
  const client = useQueryClient();
  const path = `/api/invoices/${invoice.id}/payments`;
  const pay = useMutation({
    mutationFn: ({ key, input }: Attempt) =>
      api.post<PaymentView>(path, input, { headers: { [IDEMPOTENCY_KEY_HEADER]: key } }),
    // The page behind the dialog shows how it goes on.
    onSuccess: onClose,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['/api/invoices'] });
      void client.invalidateQueries({ queryKey: [path] });
    },
  });
  // Then the payment may exist. Only the same one again is safe, so nothing can change.
  const unanswered = isUnanswered(pay.error) ? pay.variables : undefined;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    pay.mutate(
      unanswered ?? {
        key: crypto.randomUUID(),
        input: readPayment(new FormData(event.currentTarget)),
      },
    );
  }

  const payable = payableCents(invoice);
  return (
    <Dialog
      title={`Pay ${invoice.number}`}
      busy={pay.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="primary" busy={pay.isPending}>
          {unanswered ? 'Try again' : 'Pay'}
        </Button>
      }
    >
      {unanswered ? (
        <p role="alert">
          We did not get an answer. Try again: you pay once, even if the first try did arrive.
        </p>
      ) : (
        <FormError error={pay.error} />
      )}
      <form id={formId} onSubmit={submit}>
        <fieldset className={styles.fields} disabled={unanswered !== undefined}>
          <TextField
            label={`Amount in ${invoice.currency}`}
            name="amount"
            type="number"
            // The payment without an answer may already count, and then this says $0.00.
            hint={
              unanswered
                ? undefined
                : `You can pay ${formatMoney(payable, invoice.currency)}, or a part of it`
            }
            required
            min="0.01"
            max={toAmount(payable)}
            step="0.01"
            defaultValue={toAmount(payable)}
          />
          <SelectField
            label="Card"
            name="card"
            hint="Test cards only. No money moves."
            options={CARD_OPTIONS}
          />
        </fieldset>
      </form>
    </Dialog>
  );
}

/** The API may have saved the payment: no answer came, or a proxy answered for it. */
function isUnanswered(error: unknown): boolean {
  return error instanceof RequestError && (error.status === null || error.status >= 500);
}

const toAmount = (cents: number) => (cents / 100).toFixed(2);

function readPayment(form: FormData): PayInvoiceInput {
  return {
    // 19.99 * 100 is a little less than 1999.
    amountCents: Math.round(Number(form.get('amount')) * 100),
    cardToken: String(form.get('card')),
  };
}
