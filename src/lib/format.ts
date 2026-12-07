const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const pad = (value: number) => String(value).padStart(2, '0');

export function utcParts(seconds: number) {
  const date = new Date(seconds * 1000);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    hours: date.getUTCHours(),
    minutes: date.getUTCMinutes(),
    seconds: date.getUTCSeconds(),
    weekday: date.getUTCDay(),
  };
}

/** 30 Oct 2026 */
export function formatDate(seconds: number): string {
  const { day, month, year } = utcParts(seconds);
  return `${pad(day)} ${MONTHS[month] ?? '???'} ${year}`;
}

/** 30 Oct */
export function formatShortDate(seconds: number): string {
  const { day, month } = utcParts(seconds);
  return `${pad(day)} ${MONTHS[month] ?? '???'}`;
}

/** 14:35 */
export function formatTime(seconds: number, withSeconds = false): string {
  const { hours, minutes, seconds: secs } = utcParts(seconds);
  return withSeconds ? `${pad(hours)}:${pad(minutes)}:${pad(secs)}` : `${pad(hours)}:${pad(minutes)}`;
}

/** 30 Oct 14:35 UTC */
export function formatStamp(seconds: number, withYear = false): string {
  const { year } = utcParts(seconds);
  return `${formatShortDate(seconds)} ${withYear ? `${year} ` : ''}${formatTime(seconds)} UTC`;
}

/** 2026-10-30 14:35 — explicit UTC fields for the jump control. */
export function formatDateTimeInput(seconds: number): string {
  const { year, month, day, hours, minutes } = utcParts(seconds);
  return `${year}-${pad(month + 1)}-${pad(day)} ${pad(hours)}:${pad(minutes)}`;
}

/** Parse explicit UTC fields ("YYYY-MM-DD HH:mm") back to Unix seconds. */
export function parseDateTimeInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const seconds = Number(match[6] ?? 0);
  if (![year, month, day, hours, minutes, seconds].every(Number.isFinite)) return null;
  return Date.UTC(year, month - 1, day, hours, minutes, seconds) / 1000;
}

export function formatPrice(value: number): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatMacd(value: number): string {
  return value.toFixed(2);
}

export function formatSignedMacd(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

export function formatInteger(value: number): string {
  return value.toLocaleString('en-US');
}

/** 0.625 → "62%" (win-rate ratios are 0..1). */
export function formatPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

/** Signed R multiple, one decimal: +0.4 / −1.0 / 0.0. */
export function formatSignedR(value: number): string {
  const text = value.toFixed(1);
  if (text === '0.0' || text === '-0.0') return '0.0';
  return value > 0 ? `+${text}` : text.replace('-', '−');
}

export function formatSignedPrice(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}

export function zoneName(side: number): 'ABOVE ZERO' | 'BELOW ZERO' | 'UNKNOWN' {
  if (side === 1) return 'ABOVE ZERO';
  if (side === -1) return 'BELOW ZERO';
  return 'UNKNOWN';
}

export function zoneShort(side: number): 'AZ' | 'BZ' | '—' {
  if (side === 1) return 'AZ';
  if (side === -1) return 'BZ';
  return '—';
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
