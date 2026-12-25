import {
  canCancel,
  canTransition,
  type ExceptionSummary,
  type Page,
  type ParcelView,
  type ShipmentDetail,
  type ShipmentLegView,
} from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api } from '../../api/client';
import {
  AddressLines,
  Button,
  Card,
  DateTime,
  EmptyState,
  ErrorState,
  Facts,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
  type Column,
} from '../../components';
import { formatDimensions, formatMoney, formatServiceLevel, formatWeight } from '../../format';
import { useCurrentUser } from '../../session/session';
import { CancelDialog, CONTACT_US } from './CancelDialog';
import { ProblemDialog } from './ProblemDialog';
import { ShipmentHistory } from './ShipmentHistory';
import type { FromShipmentList } from './ShipmentsPage';
import { TrackingLinkDialog } from './TrackingLinkDialog';
import styles from './ShipmentPage.module.css';

export function ShipmentPage() {
  const id = useParams().id!;
  const { role } = useCurrentUser();
  const [cancelling, setCancelling] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const from = useLocation().state as FromShipmentList | null;
  const back = { to: `/shipments${from?.search ?? ''}`, label: 'Shipments' };

  const query = useQuery({
    queryKey: ['/api/shipments', id],
    queryFn: ({ signal }) => api.get<ShipmentDetail>(`/api/shipments/${id}`, { signal }),
  });
  if (!query.data) {
    return (
      <>
        <PageHeader title="Shipment" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  const shipment = query.data;
  const isDispatcher = role === 'dispatcher' || role === 'admin';
  const mayShare = role === 'customer' || isDispatcher;
  const mayCancel = canCancel(shipment.status, role);
  const mayReport =
    isDispatcher && canTransition(shipment.status, 'exception', { allowReopen: true });
  function askToCancel() {
    setCancelling(true);
    // The label may have been bought since the page was loaded, and that costs a fee.
    void query.refetch();
  }
  return (
    <>
      <PageHeader
        title={shipment.reference}
        back={back}
        actions={
          (mayShare || mayCancel || mayReport) && (
            <>
              {mayCancel && (
                <Button variant="danger" onClick={askToCancel}>
                  Cancel shipment
                </Button>
              )}
              {mayReport && (
                <Button onClick={() => setReporting(true)}>
                  {shipment.status === 'delivered' ? 'Reopen' : 'Report a problem'}
                </Button>
              )}
              {mayShare && <Button onClick={() => setSharing(true)}>Tracking link</Button>}
            </>
          )
        }
      >
        <StatusBadge status={shipment.status} /> since{' '}
        <DateTime value={shipment.statusOccurredAt} />
      </PageHeader>
      {shipment.status === 'exception' && role === 'customer' && <p>{CONTACT_US}</p>}
      {shipment.status === 'exception' && isDispatcher && <OpenException shipmentId={id} />}

      <div className={styles.columns}>
        <div className={styles.main}>
          <Card title="Route">
            <div className={styles.route}>
              <div>
                <h3 className={styles.place}>From</h3>
                <AddressLines address={shipment.origin} />
              </div>
              <div>
                <h3 className={styles.place}>To</h3>
                <AddressLines address={shipment.destination} />
              </div>
            </div>
          </Card>
          <Card title="Details">
            <Facts items={detailsOf(shipment)} />
          </Card>
          <h2 className={styles.heading}>Legs</h2>
          <Table
            caption="Legs"
            columns={legColumns}
            rows={shipment.legs}
            rowKey={(leg) => leg.id}
            empty={
              <EmptyState title="No legs">
                A shipment gets its legs and carriers when it is booked.
              </EmptyState>
            }
          />
          <h2 className={styles.heading}>Parcels</h2>
          <Table
            caption="Parcels"
            columns={parcelColumns}
            rows={shipment.parcels}
            rowKey={(parcel) => parcel.id}
            empty={<EmptyState title="No parcels" />}
          />
        </div>
        <Card title="History">
          <ShipmentHistory entries={shipment.history} />
        </Card>
      </div>

      {cancelling && <CancelDialog shipment={shipment} onClose={() => setCancelling(false)} />}
      {reporting && <ProblemDialog shipment={shipment} onClose={() => setReporting(false)} />}
      {sharing && <TrackingLinkDialog shipment={shipment} onClose={() => setSharing(false)} />}
    </>
  );
}

/** The way to the place where a dispatcher solves the problem. */
function OpenException({ shipmentId }: { shipmentId: string }) {
  const query = { shipmentId };
  const { data } = useQuery({
    queryKey: ['/api/exceptions', query],
    queryFn: ({ signal }) => api.get<Page<ExceptionSummary>>('/api/exceptions', { query, signal }),
  });
  const exception = data?.items[0];
  if (!exception) return null;
  return (
    <p>
      <Link to={`/exceptions/${exception.id}`}>Solve the problem</Link>
      {exception.assignee && ` (${exception.assignee.name} has it)`}
    </p>
  );
}

const isOnTheWay = ({ status, deliveredAt }: ShipmentDetail) =>
  status !== 'cancelled' && !deliveredAt;

function detailsOf(shipment: ShipmentDetail) {
  return {
    Customer: shipment.customer.name,
    'Customer reference': shipment.customerRef,
    Service: formatServiceLevel(shipment.serviceLevel),
    Price:
      shipment.priceCents === null ? null : formatMoney(shipment.priceCents, shipment.currency),
    Created: <DateTime value={shipment.createdAt} />,
    Booked: <DateTime value={shipment.bookedAt} />,
    Promised: <DateTime value={shipment.promisedAt} dateOnly />,
    ...(shipment.deliveredAt && { Delivered: <DateTime value={shipment.deliveredAt} /> }),
    ...(isOnTheWay(shipment) && {
      Estimated: <DateTime value={shipment.estimatedAt} dateOnly />,
    }),
  };
}

const legColumns: Column<ShipmentLegView>[] = [
  { header: 'Leg', cell: (leg) => leg.sequence },
  { header: 'Carrier', cell: (leg) => leg.carrier.name },
  { header: 'Status', cell: (leg) => <StatusBadge status={leg.status} /> },
  { header: 'Tracking number', cell: (leg) => leg.trackingNumber ?? '–' },
  { header: 'From', cell: (leg) => leg.origin.city, wideOnly: true },
  { header: 'To', cell: (leg) => leg.destination.city, wideOnly: true },
];

const parcelColumns: Column<ParcelView>[] = [
  { header: 'Contents', cell: (parcel) => parcel.description || 'No description' },
  { header: 'Weight', cell: (parcel) => formatWeight(parcel.weightGrams), align: 'end' },
  {
    header: 'Size',
    cell: ({ lengthMm, widthMm, heightMm }) => formatDimensions(lengthMm, widthMm, heightMm),
    align: 'end',
  },
];
