import type { OrderDetail } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useParams } from 'react-router';
import { api } from '../../api/client';
import { AddressLines, Card, EmptyState, ErrorState, Loading, PageHeader } from '../../components';
import { formatServiceLevel } from '../../format';
import { OrderStatusBadge } from './OrderStatusBadge';
import { PackedOrder } from './PackedOrder';
import { PackForm } from './PackForm';
import type { FromPacking } from './PackingPage';

export function PackOrderPage() {
  const id = useParams().id!;
  const from = useLocation().state as FromPacking | null;
  const back = { to: `/packing${from?.search ?? ''}`, label: 'Packing' };
  const query = useQuery({
    queryKey: ['/api/orders', id],
    queryFn: ({ signal }) => api.get<OrderDetail>(`/api/orders/${id}`, { signal }),
  });
  const order = query.data;
  if (!order) {
    return (
      <>
        <PageHeader title="Order" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader title={order.reference} back={back}>
        <OrderStatusBadge status={order.status} />{' '}
        {[order.customer.name, order.customerRef, formatServiceLevel(order.serviceLevel)]
          .filter(Boolean)
          .join(', ')}
      </PageHeader>
      <Step order={order} />
      <Card title="Goes to">
        <AddressLines address={order.shipTo} />
      </Card>
    </>
  );
}

function Step({ order }: { order: OrderDetail }) {
  switch (order.status) {
    case 'picked':
      return <PackForm order={order} />;
    case 'packed':
    case 'dispatched':
      return <PackedOrder order={order} />;
    case 'cancelled':
      return <EmptyState title="We found nothing of this order, so there is nothing to pack" />;
    default:
      return (
        <EmptyState title="Not everything is picked yet">Come back a little later.</EmptyState>
      );
  }
}
