import { formatDate, formatDateTime } from '../format';

interface DateTimeProps {
  /** ISO 8601, as the API sends it. */
  value: string | null;
  /** Leave out the time of day. */
  dateOnly?: boolean;
}

/** A moment in the time zone of the device, or a dash when there is none yet. */
export function DateTime({ value, dateOnly = false }: DateTimeProps) {
  if (!value) return '–';
  return <time dateTime={value}>{dateOnly ? formatDate(value) : formatDateTime(value)}</time>;
}
