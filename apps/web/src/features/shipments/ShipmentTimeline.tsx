import type { ShipmentHistoryEntry, StatusSource } from '@haulboard/contracts';
import { DateTime, StatusBadge } from '../../components';
import styles from './ShipmentHistory.module.css';

/** Carriers often report a while after the fact. A shorter delay is not worth a line. */
const LATE_MS = 5 * 60 * 1000;

/** What happened to the shipment, newest first. */
export function ShipmentHistory({ entries }: { entries: readonly ShipmentHistoryEntry[] }) {
  return (
    <ol className={styles.history}>
      {entries.toReversed().map((entry) => (
        <li key={entry.id} className={styles.entry}>
          <StatusBadge status={entry.to} />
          <p>
            <DateTime value={entry.occurredAt} />
          </p>
          {entry.reason && <p>{entry.reason}</p>}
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

function isLate({ occurredAt, recordedAt }: ShipmentHistoryEntry): boolean {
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
