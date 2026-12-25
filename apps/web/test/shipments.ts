import type { ShipmentDetail, ShipmentLegView, TimelineEntry } from '@haulboard/contracts';

const place = (name: string, city: string) => ({
  name,
  line1: '1 Test Street',
  city,
  region: 'OR',
  postalCode: '97201',
  country: 'US',
});

export const shipment = (changes: Partial<ShipmentDetail> = {}): ShipmentDetail => ({
  id: 'shipment-1',
  reference: 'HB-2026-000001',
  customer: { id: 'customer-1', code: 'TEST', name: 'Test Kitchenware' },
  customerRef: 'PO-77',
  status: 'booked',
  statusOccurredAt: '2026-07-02T10:00:00.000Z',
  serviceLevel: 'express',
  origin: place('Test Warehouse', 'Portland'),
  destination: place('Test Shop', 'Salem'),
  promisedAt: null,
  estimatedAt: null,
  deliveredAt: null,
  createdAt: '2026-07-02T09:00:00.000Z',
  bookedAt: '2026-07-02T10:00:00.000Z',
  priceCents: 4_250,
  fuelCents: 250,
  currency: 'USD',
  legs: [],
  parcels: [
    {
      id: 'parcel-1',
      weightGrams: 12_400,
      lengthMm: 600,
      widthMm: 400,
      heightMm: 300,
      description: 'Pans',
    },
  ],
  history: [
    {
      id: '1',
      from: null,
      to: 'created',
      source: 'user',
      reason: null,
      occurredAt: '2026-07-02T09:00:00.000Z',
      recordedAt: '2026-07-02T09:00:00.000Z',
    },
    {
      id: '2',
      from: 'created',
      to: 'booked',
      source: 'user',
      reason: null,
      occurredAt: '2026-07-02T10:00:00.000Z',
      recordedAt: '2026-07-02T10:00:00.000Z',
    },
  ],
  ...changes,
});

export const leg = (trackingNumber: string | null): ShipmentLegView => ({
  id: 'leg-1',
  sequence: 1,
  carrier: { id: 'test', name: 'Test Carrier' },
  carrierService: null,
  trackingNumber,
  status: 'booked',
  statusOccurredAt: '2026-07-02T10:00:00.000Z',
  origin: place('Test Warehouse', 'Portland'),
  destination: place('Test Shop', 'Salem'),
});

/** The answer of a list. */
export const page = (items: unknown[]) => ({ body: { items, nextCursor: null } });

export const timelineEntry = (changes: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id: 'status-1',
  status: 'created',
  text: null,
  place: null,
  source: 'user',
  occurredAt: '2026-07-02T09:00:00.000Z',
  recordedAt: '2026-07-02T09:00:00.000Z',
  ...changes,
});

/** The page of a shipment asks for its timeline too. For tests about something else. */
export const timelineRoute = {
  'GET /api/shipments/shipment-1/timeline': () => ({ body: [timelineEntry()] }),
};
