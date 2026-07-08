import type { SavedAddress } from '@haulboard/contracts';
import { useState } from 'react';
import { useCursorList } from '../../api/cursor-list';
import { AddressLines, Button, Card, ErrorState, Loading, LoadMore } from '../../components';
import { AddressDialog } from './AddressDialog';
import { ArchiveDialog } from './ArchiveDialog';
import styles from './SavedAddresses.module.css';

interface SavedAddressesProps {
  customerId: string;
  /** Only the customer and admins change addresses. */
  canEdit: boolean;
}

type OpenDialog = { kind: 'add' } | { kind: 'edit' | 'archive'; address: SavedAddress };

export function SavedAddresses({ customerId, canEdit }: SavedAddressesProps) {
  const path = `/api/customers/${customerId}/addresses`;
  const list = useCursorList<SavedAddress>(path);
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const close = () => setOpen(null);

  return (
    <Card
      title="Saved addresses"
      actions={canEdit && <Button onClick={() => setOpen({ kind: 'add' })}>Add address</Button>}
    >
      {list.isPending && <Loading />}
      {list.error && <ErrorState error={list.error} onRetry={list.retry} />}
      {!list.isPending && !list.error && list.items.length === 0 && (
        <p className={styles.empty}>
          No saved addresses.
          {canEdit && ' Save the places you ship from and to, so that you type them only once.'}
        </p>
      )}
      {list.items.length > 0 && (
        <ul className={styles.list}>
          {list.items.map((address) => (
            <li key={address.id} className={styles.item}>
              <h3 className={styles.label}>{address.label}</h3>
              <AddressLines address={address} />
              {canEdit && (
                <div className={styles.buttons}>
                  <Button
                    aria-label={`Edit ${address.label}`}
                    onClick={() => setOpen({ kind: 'edit', address })}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="quiet"
                    aria-label={`Archive ${address.label}`}
                    onClick={() => setOpen({ kind: 'archive', address })}
                  >
                    Archive
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.hasMore && <LoadMore {...list} />}

      {open?.kind === 'add' && <AddressDialog path={path} onClose={close} />}
      {open?.kind === 'edit' && (
        <AddressDialog path={path} address={open.address} onClose={close} />
      )}
      {open?.kind === 'archive' && (
        <ArchiveDialog path={path} address={open.address} onClose={close} />
      )}
    </Card>
  );
}
