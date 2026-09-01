import type { ShipmentHistoryEntry, TimelineEntry } from '@haulboard/contracts';
import type { TrackingEvent } from '@haulboard/db';

/** The part of a stored event that people see. The carrier's code is for support. */
export type Scan = Pick<
  TrackingEvent,
  'id' | 'carrierId' | 'status' | 'description' | 'city' | 'region' | 'occurredAt' | 'receivedAt'
>;

/**
 * Puts the statuses of a shipment and the scans of its carriers in one list, by the time
 * that they happened. A scan and the status that came from it are one entry.
 */
export function mergeTimeline(
  history: readonly ShipmentHistoryEntry[],
  scans: readonly Scan[],
): TimelineEntry[] {
  const left = new Set(scans);
  const statuses = history.map(({ id, to, source, reason, occurredAt, recordedAt }) => {
    const scan = scanBehind({ to, source, occurredAt }, [...left]);
    if (scan) left.delete(scan);
    return {
      id: `status-${id}`,
      status: to,
      text: reason ?? scan?.description ?? null,
      place: scan ? placeOf(scan) : null,
      source,
      occurredAt,
      recordedAt,
    };
  });
  const others = [...left].map((scan): TimelineEntry => {
    return {
      id: `scan-${scan.id}`,
      status: null,
      text: scan.description,
      place: placeOf(scan),
      source: `carrier:${scan.carrierId}`,
      occurredAt: scan.occurredAt.toISOString(),
      recordedAt: scan.receivedAt.toISOString(),
    };
  });
  return [...statuses, ...others].sort(byTime);
}

/** The times are ISO 8601 in UTC, so they sort like text. */
function byTime(a: TimelineEntry, b: TimelineEntry): number {
  if (a.occurredAt !== b.occurredAt) return a.occurredAt < b.occurredAt ? -1 : 1;
  if (a.recordedAt !== b.recordedAt) return a.recordedAt < b.recordedAt ? -1 : 1;
  return 0;
}

/**
 * The scan that gave the shipment this status. Its own status can be another one: the end of
 * the first leg is `delivered` for the carrier, and `in_transit` for the shipment.
 */
function scanBehind(
  { to, source, occurredAt }: Pick<ShipmentHistoryEntry, 'to' | 'source' | 'occurredAt'>,
  scans: readonly Scan[],
): Scan | undefined {
  const same = scans.filter(
    (scan) =>
      scan.status !== null &&
      source === `carrier:${scan.carrierId}` &&
      occurredAt === scan.occurredAt.toISOString(),
  );
  return same.find(({ status }) => status === to) ?? same[0];
}

const placeOf = ({ city, region }: Scan): string | null =>
  [city, region].filter(Boolean).join(', ') || null;
