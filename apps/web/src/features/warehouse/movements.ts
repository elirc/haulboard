import type { Role, StockMovementKind, StockMovementView } from '@haulboard/contracts';

/** Who may see the bins, and so the movements. */
export const MOVEMENT_ROLES: readonly Role[] = ['dispatcher', 'warehouse'];

export const MOVEMENT_KIND: Record<StockMovementKind, string> = {
  receive: 'Received',
  move: 'Moved',
  reserve: 'Reserved',
  release: 'Released',
  ship: 'Shipped',
  adjust: 'Adjusted',
};

const HEADER = [
  'Time',
  'What',
  'Item',
  'Name',
  'Bin',
  'On hand',
  'Reserved',
  'Because of',
  'Id',
  'Reason',
];

/** A file for a spreadsheet, with the times in UTC. */
export function movementsToCsv(movements: readonly StockMovementView[]): string {
  const rows = movements.map((movement) => [
    movement.createdAt,
    MOVEMENT_KIND[movement.kind],
    asText(movement.sku.code),
    asText(movement.sku.name),
    movement.bin.code,
    String(movement.onHandChange),
    String(movement.reservedChange),
    movement.cause?.type ?? '',
    movement.cause?.id ?? '',
    asText(movement.reason ?? ''),
  ]);
  return [HEADER, ...rows].map((row) => `${row.map(quote).join(',')}\r\n`).join('');
}

/** People typed these. A spreadsheet runs a text that starts like a formula. */
const asText = (text: string) => (/^[=+\-@\t\r]/.test(text) ? `'${text}` : text);

const quote = (cell: string) => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
