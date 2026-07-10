import type { SaveAddressRequest, SavedAddress } from '@haulboard/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, type FormEvent } from 'react';
import { api } from '../../api/client';
import { fieldErrors } from '../../api/errors';
import { Button, Dialog, FormError, TextField, useToast } from '../../components';
import styles from './AddressDialog.module.css';

interface AddressDialogProps {
  /** The list that the address belongs to. */
  path: string;
  /** Leave it out for a new address. */
  address?: SavedAddress;
  onClose: () => void;
}

export function AddressDialog({ path, address, onClose }: AddressDialogProps) {
  const formId = useId();
  const client = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (input: SaveAddressRequest) =>
      address
        ? api.put<SavedAddress>(`${path}/${address.id}`, input)
        : api.post<SavedAddress>(path, input),
    onSuccess: (saved) => {
      toast(`${saved.label} is saved`);
      onClose();
    },
    // After an error too. When the answer got lost, people look here whether it was saved.
    onSettled: () => void client.invalidateQueries({ queryKey: [path] }),
  });
  const errors = fieldErrors(save.error);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save.mutate(readAddress(new FormData(event.currentTarget)));
  }

  return (
    <Dialog
      title={address ? `Edit ${address.label}` : 'Add an address'}
      busy={save.isPending}
      onClose={onClose}
      action={
        <Button type="submit" form={formId} variant="primary" busy={save.isPending}>
          Save address
        </Button>
      }
    >
      <FormError error={save.error} />
      <form id={formId} className={styles.form} onSubmit={submit}>
        <div className={styles.wide}>
          <TextField
            label="Label"
            name="label"
            hint="How you find it again, such as Main warehouse"
            required
            maxLength={60}
            defaultValue={address?.label}
            error={errors.label}
          />
        </div>
        <div className={styles.wide}>
          <TextField
            label="Person or company"
            name="name"
            required
            maxLength={120}
            defaultValue={address?.name}
            error={errors.name}
          />
        </div>
        <div className={styles.wide}>
          <TextField
            label="Street and number"
            name="line1"
            required
            maxLength={200}
            defaultValue={address?.line1}
            error={errors.line1}
          />
        </div>
        <div className={styles.wide}>
          <TextField
            label="Suite, floor or dock (optional)"
            name="line2"
            maxLength={200}
            defaultValue={address?.line2}
            error={errors.line2}
          />
        </div>
        <TextField
          label="City"
          name="city"
          required
          maxLength={100}
          defaultValue={address?.city}
          error={errors.city}
        />
        <TextField
          label="State or region"
          name="region"
          required
          maxLength={50}
          defaultValue={address?.region}
          error={errors.region}
        />
        <TextField
          label="Postal code"
          name="postalCode"
          required
          minLength={3}
          maxLength={12}
          defaultValue={address?.postalCode}
          error={errors.postalCode}
        />
        <TextField
          label="Country code"
          name="country"
          hint="Two letters, such as US"
          required
          pattern="[A-Za-z]{2}"
          maxLength={2}
          defaultValue={address?.country ?? 'US'}
          error={errors.country}
        />
        <div className={styles.wide}>
          <TextField
            label="Phone (optional)"
            name="phone"
            type="tel"
            hint="The driver calls it when nobody is there"
            maxLength={30}
            defaultValue={address?.phone}
            error={errors.phone}
          />
        </div>
      </form>
    </Dialog>
  );
}

function readAddress(form: FormData): SaveAddressRequest {
  const text = (name: string) => String(form.get(name)).trim();
  return {
    label: text('label'),
    name: text('name'),
    line1: text('line1'),
    line2: text('line2') || undefined,
    city: text('city'),
    region: text('region'),
    postalCode: text('postalCode'),
    country: text('country').toUpperCase(),
    phone: text('phone') || undefined,
  };
}
