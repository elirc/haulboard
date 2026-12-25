import type { StatusSource, TimelineEntry } from '@haulboard/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { DateTime, ErrorState, Loading, StatusBadge } from '../../components';
import styles from './ShipmentTimeline.module.css';

/** Carriers often report a while after the fact. A shorter delay is not worth a line. */
const LATE_MS = 5 * 60 * 1000;

/** What happened to the shipment and where the carriers scanned it, newest first. */
export function ShipmentTimeline({ shipmentId }: { shipmentId: string }) {
  const query = useQuery({
    // Below the shipment, so that every change of it loads this again too.
    queryKey: ['/api/shipments', shipmentId, 'timeline'],
    queryFn: ({ signal }) =>
      api.get<TimelineEntry[]>(`/api/shipments/${shipmentId}/timeline`, { signal }),
  });
  if (query.isPending) return <Loading />;
  if (!query.data) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;

  return (
    <ol className={styles.timeline}>
      {query.data.toReversed().map((entry) => (
        <li key={entry.id} className={styles.entry}>
          {entry.status && <StatusBadge status={entry.status} />}
          {(entry.text || !entry.status) && <p>{entry.text ?? 'Scanned'}</p>}
          <p>
            <DateTime value={entry.occurredAt} />
            {entry.place && `, ${entry.place}`}
          </p>
          <p className={styles.source}>
            {sourceLabel(entry.source)}
            {isLate(entry) && (
              <>
                , reported <DateTime value={entry.recordedAt} />
              </>
            )}
          </p>
        </li>
      ))}
    </ol>
  );
}

function isLate({ occurredAt, recordedAt }: TimelineEntry): boolean {
  return Date.parse(recordedAt) - Date.parse(occurredAt) > LATE_MS;
}

export function sourceLabel(source: StatusSource): string {
  if (source.startsWith('carrier:')) return 'By the carrier';
  const labels: Record<string, string> = {
    user: 'By the customer or our staff',
    api: 'Through the API',
    driver: 'By the driver',
    system: 'By Haulboard',
  };
  return labels[source] ?? source;
}
