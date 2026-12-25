import type { ExceptionResolution } from '@haulboard/contracts';
import { Badge, type BadgeTone } from '../../../components';

const RESOLUTION: Record<ExceptionResolution, { label: string; tone: BadgeTone }> = {
  resumed: { label: 'Resumed', tone: 'good' },
  moved_on: { label: 'Moved on', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

/** How an exception ended, or that it is still open. */
export function ResolutionBadge({ resolution }: { resolution: ExceptionResolution | null }) {
  if (!resolution) return <Badge tone="bad">Open</Badge>;
  const { label, tone } = RESOLUTION[resolution];
  return <Badge tone={tone}>{label}</Badge>;
}
