import type { AssignExceptionInput, ExceptionDetail, ShipmentDetail } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { api } from '../../../api/client';
import {
  AddressLines,
  Button,
  Card,
  DateTime,
  ErrorState,
  Facts,
  FormError,
  Loading,
  PageHeader,
} from '../../../components';
import { useCurrentUser } from '../../../session/session';
import { CancelDialog } from '../CancelDialog';
import { sourceLabel } from '../ShipmentTimeline';
import styles from '../ShipmentPage.module.css';
import { AssignDialog } from './AssignDialog';
import type { FromExceptionList } from './ExceptionsPage';
import { Notes } from './Notes';
import { ResolutionBadge } from './ResolutionBadge';
import { ResumeDialog } from './ResumeDialog';
import { useException, useExceptionChange } from './use-exception';

/** Everything a dispatcher needs to solve one problem. */
export function ExceptionPage() {
  const id = useParams().id!;
  const { id: myId } = useCurrentUser();
  const [open, setOpen] = useState<'assign' | 'resume' | 'cancel' | null>(null);
  const from = useLocation().state as FromExceptionList | null;
  const back = { to: `/exceptions${from?.search ?? ''}`, label: 'Exceptions' };

  const query = useException(id);
  const exception = query.data;
  const shipmentId = exception?.shipment.id;
  const shipment = useQuery({
    queryKey: ['/api/shipments', shipmentId],
    queryFn: ({ signal }) => api.get<ShipmentDetail>(`/api/shipments/${shipmentId}`, { signal }),
    enabled: shipmentId !== undefined,
  });
  const take = useExceptionChange(id, (path, input: AssignExceptionInput) =>
    api.put(`${path}/assignee`, input),
  );

  if (!exception) {
    return (
      <>
        <PageHeader title="Exception" back={back} />
        {query.isPending ? (
          <Loading />
        ) : (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        )}
      </>
    );
  }

  const { assignee, resolvedAt, resolvedBy, resumesTo } = exception;
  const isOpen = resolvedAt === null;
  const close = () => setOpen(null);
  return (
    <>
      <PageHeader
        title={`Problem with ${exception.shipment.reference}`}
        back={back}
        actions={
          isOpen && (
            <>
              {shipment.data && (
                <Button variant="danger" onClick={() => setOpen('cancel')}>
                  Cancel shipment
                </Button>
              )}
              <Button onClick={() => setOpen('assign')}>Hand over</Button>
              {!assignee && (
                <Button
                  busy={take.isPending}
                  onClick={() => take.mutate({ assigneeId: myId, previousId: null })}
                >
                  Take it
                </Button>
              )}
              {resumesTo && (
                <Button variant="primary" onClick={() => setOpen('resume')}>
                  Resume
                </Button>
              )}
            </>
          )
        }
      >
        <ResolutionBadge resolution={exception.resolution} />{' '}
        {isOpen ? 'since ' : resolvedBy ? `by ${resolvedBy.name}, ` : ''}
        <DateTime value={resolvedAt ?? exception.createdAt} />
      </PageHeader>
      {isOpen && <FormError error={take.error} />}
      {isOpen && !resumesTo && (
        <p>
          The carrier gave us no label, so this shipment cannot go on like this. It needs another
          carrier first.
        </p>
      )}

      <div className={styles.columns}>
        <div className={styles.main}>
          <Card title="What happened">
            <Facts items={factsOf(exception)} />
          </Card>
          <Notes exception={exception} />
        </div>
        <Card title="Goes to">
          {shipment.data ? (
            <AddressLines address={shipment.data.destination} />
          ) : shipment.error ? (
            <ErrorState error={shipment.error} onRetry={() => shipment.refetch()} />
          ) : (
            <Loading />
          )}
        </Card>
      </div>

      {open === 'assign' && <AssignDialog exception={exception} onClose={close} />}
      {open === 'resume' && resumesTo && (
        <ResumeDialog exception={exception} resumesTo={resumesTo} onClose={close} />
      )}
      {open === 'cancel' && shipment.data && (
        <CancelDialog shipment={shipment.data} onClose={close} />
      )}
    </>
  );
}

function factsOf(exception: ExceptionDetail) {
  const { shipment, customer } = exception;
  return {
    Reason: exception.reason,
    // Customers cannot report a problem here, they call us.
    Reported: exception.source === 'user' ? 'By our staff' : sourceLabel(exception.source),
    Happened: <DateTime value={exception.occurredAt} />,
    'Taken by': exception.assignee?.name ?? 'Nobody',
    Shipment: <Link to={`/shipments/${shipment.id}`}>{shipment.reference}</Link>,
    Customer: <Link to={`/customers/${customer.id}`}>{customer.name}</Link>,
    Carrier: exception.carrier?.name,
    'Tracking number': exception.trackingNumber,
  };
}
