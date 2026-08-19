import {
  expectedDate,
  isFinalStatus,
  type TrackedPlace,
  type TrackedShipment,
} from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useParams } from 'react-router';
import { api, RequestError } from '../../api/client';
import { DateTime, ErrorState, Facts, Loading, StatusBadge } from '../../components';
import { EntryPage } from '../../session/EntryPage';
import styles from './TrackPage.module.css';

/** Where a tracking link leads. The person who opens it has no login. */
export function TrackPage() {
  const token = useParams().token!;
  const query = useQuery({
    queryKey: ['/public/track', token],
    queryFn: ({ signal }) =>
      api.get<TrackedShipment>(`/public/track/${encodeURIComponent(token)}`, { signal }),
  });

  if (query.data) return <Tracked shipment={query.data} />;
  if (query.isPending) {
    return (
      <Frame title="Track a shipment">
        <Loading />
      </Frame>
    );
  }
  if (query.error instanceof RequestError && query.error.status === 404) {
    return (
      <Frame title="This link does not work">
        <p>
          Somebody may have turned it off, or a part of the address is missing. Ask whoever sent it
          to you for a new one.
        </p>
      </Frame>
    );
  }
  return (
    <Frame title="Track a shipment">
      <ErrorState error={query.error} onRetry={() => query.refetch()} />
    </Frame>
  );
}

function Tracked({ shipment }: { shipment: TrackedShipment }) {
  const { status, deliveredAt } = shipment;
  const expectedAt = expectedDate(shipment);
  // Nobody knows the date while there is a problem, so do not promise one.
  const isMoving = !isFinalStatus(status) && status !== 'exception';
  return (
    <Frame title={shipment.reference}>
      <p>
        <StatusBadge status={status} /> since <DateTime value={shipment.statusOccurredAt} />
      </p>
      {status === 'exception' && (
        <p>There is a problem on the way. The sender can tell you what happens next.</p>
      )}
      <Facts
        items={{
          From: placeName(shipment.from),
          To: placeName(shipment.to),
          ...(isMoving && expectedAt && { Expected: <DateTime value={expectedAt} dateOnly /> }),
          ...(deliveredAt && { Delivered: <DateTime value={deliveredAt} /> }),
        }}
      />
      <h2 className={styles.heading}>What happened so far</h2>
      <ol className={styles.steps}>
        {shipment.steps.toReversed().map((step) => (
          <li key={`${step.status} ${step.occurredAt}`} className={styles.step}>
            <StatusBadge status={step.status} />
            <DateTime value={step.occurredAt} />
          </li>
        ))}
      </ol>
    </Frame>
  );
}

/** People forward these links and paste them anywhere. Search engines should not keep them. */
function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <EntryPage title={title}>
      <meta name="robots" content="noindex" />
      {children}
    </EntryPage>
  );
}

const placeName = ({ city, region, country }: TrackedPlace) =>
  [city, region, country].filter(Boolean).join(', ');
