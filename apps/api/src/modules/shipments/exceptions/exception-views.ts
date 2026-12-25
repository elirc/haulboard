import type {
  CustomerRef,
  ExceptionDetail,
  ExceptionSummary,
  PersonRef,
  StatusSource,
} from '@haulboard/contracts';
import type { Prisma } from '@haulboard/db';
import { shipmentStatusAfterProblem } from '../leg-rules';

export const summaryFields = {
  id: true,
  customerId: true,
  reason: true,
  source: true,
  occurredAt: true,
  createdAt: true,
  assigneeId: true,
  resolvedAt: true,
  resolution: true,
  shipment: { select: { id: true, reference: true, status: true } },
  // Only the name. Anything more about a carrier comes from its own module.
  leg: { select: { trackingNumber: true, carrier: { select: { id: true, name: true } } } },
} satisfies Prisma.ShipmentExceptionSelect;

export const detailFields = {
  ...summaryFields,
  resolvedById: true,
  shipment: {
    select: {
      ...summaryFields.shipment.select,
      legs: {
        orderBy: { sequence: 'asc' },
        select: { status: true, startedAt: true, carrierService: true, trackingNumber: true },
      },
    },
  },
  notes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.ShipmentExceptionSelect;

type SummaryRow = Prisma.ShipmentExceptionGetPayload<{ select: typeof summaryFields }>;
type DetailRow = Prisma.ShipmentExceptionGetPayload<{ select: typeof detailFields }>;
type Names = ReadonlyMap<string, { name: string }>;

export function toSummary(row: SummaryRow, customer: CustomerRef, people: Names): ExceptionSummary {
  const { id, reference, status } = row.shipment;
  return {
    id: row.id,
    shipment: { id, reference, status },
    customer,
    reason: row.reason,
    source: row.source as StatusSource,
    carrier: row.leg?.carrier ?? null,
    trackingNumber: row.leg?.trackingNumber ?? null,
    occurredAt: row.occurredAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    assignee: personOf(row.assigneeId, people),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolution: row.resolution,
  };
}

export function toDetail(row: DetailRow, customer: CustomerRef, people: Names): ExceptionDetail {
  return {
    ...toSummary(row, customer, people),
    resolvedBy: personOf(row.resolvedById, people),
    resumesTo: row.resolvedAt ? null : shipmentStatusAfterProblem(row.shipment.legs),
    notes: row.notes.map(({ id, authorId, text, createdAt }) => ({
      id,
      author: personOf(authorId, people)!,
      text,
      createdAt: createdAt.toISOString(),
    })),
  };
}

/** Users are never deleted, so everybody has a name. */
function personOf(id: string | null, people: Names): PersonRef | null {
  return id === null ? null : { id, name: people.get(id)!.name };
}
