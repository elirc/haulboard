import type { OrderDetail, OrderPackage } from '@haulboard/contracts';
import { useState } from 'react';
import { Link } from 'react-router';
import {
  Button,
  Card,
  DateTime,
  Dialog,
  EmptyState,
  Facts,
  FormError,
  StatusBadge,
  Table,
  type Column,
} from '../../components';
import { formatCount, formatDimensions, formatWeight } from '../../format';
import styles from './PackedOrder.module.css';
import { useOrderStep } from './use-order-step';

const columns: Column<OrderPackage>[] = [
  { header: 'Package', cell: ({ number }) => number },
  { header: 'Contents', cell: ({ lines }) => <Contents lines={lines} /> },
  { header: 'Weight', cell: ({ weightGrams }) => formatWeight(weightGrams), align: 'end' },
  {
    header: 'Size',
    cell: ({ lengthMm, widthMm, heightMm }) => formatDimensions(lengthMm, widthMm, heightMm),
    align: 'end',
    wideOnly: true,
  },
];

export function PackedOrder({ order }: { order: OrderDetail }) {
  const { shipment, status, packages } = order;
  const [leaving, setLeaving] = useState(false);
  const replace = useOrderStep(order.id, 'shipment');
  const isPacked = status === 'packed';

  return (
    <>
      <Table
        caption="Packages"
        columns={columns}
        rows={packages}
        rowKey={(pack) => pack.id}
        empty={<EmptyState title="No packages" />}
      />
      {shipment && (
        <Card
          title="Shipment"
          actions={
            <>
              {isPacked && shipment.status === 'cancelled' && (
                <Button variant="primary" busy={replace.isPending} onClick={() => replace.mutate()}>
                  Make a new shipment
                </Button>
              )}
              {isPacked && !['created', 'cancelled'].includes(shipment.status) && (
                <Button variant="primary" onClick={() => setLeaving(true)}>
                  Packages have left
                </Button>
              )}
            </>
          }
        >
          <FormError error={replace.error} />
          <Facts
            items={{
              Reference: <Link to={`/shipments/${shipment.id}`}>{shipment.reference}</Link>,
              Status: <StatusBadge status={shipment.status} />,
              Dispatched: <DateTime value={order.dispatchedAt} />,
            }}
          />
          {isPacked && shipment.status === 'created' && (
            <p className={styles.note}>
              A dispatcher still has to book this. Keep the packages here until then.
            </p>
          )}
        </Card>
      )}
      {leaving && <DispatchDialog order={order} onClose={() => setLeaving(false)} />}
    </>
  );
}

function DispatchDialog({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const dispatch = useOrderStep(order.id, 'dispatch');
  const count = order.packages.length;
  return (
    <Dialog
      title={count === 1 ? 'Has the package left?' : `Have all ${count} packages left?`}
      description={<p>The goods leave our stock with this. It cannot be undone.</p>}
      closeLabel="Not yet"
      busy={dispatch.isPending}
      onClose={onClose}
      action={
        <Button
          variant="primary"
          busy={dispatch.isPending}
          onClick={() => dispatch.mutate(undefined, { onSuccess: onClose })}
        >
          Yes, they have left
        </Button>
      }
    >
      <FormError error={dispatch.error} />
    </Dialog>
  );
}

function Contents({ lines }: Pick<OrderPackage, 'lines'>) {
  return (
    <ul>
      {lines.map(({ sku, quantity }) => (
        <li key={sku.id}>
          {formatCount(quantity)} × {sku.code}
        </li>
      ))}
    </ul>
  );
}
