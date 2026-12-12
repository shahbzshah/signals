/** Ported from Wickline's Countdown primitive fmt (primitives.js). */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}:${pad(m)}:${pad(sec)}`;
  return `${pad(m)}:${pad(sec)}`;
}

/**
 * Seconds left in the forming bar. Bar times are exchange time, so the
 * caller's clock is shifted by `exchangeOffsetSec` (exchangeNow - localNow,
 * sampled when a new bar first arrives). Null while the offset is unknown.
 */
export function barRemaining(
  lastBarTime: number,
  timeframeSec: number,
  nowMs: number,
  exchangeOffsetSec: number | null,
): number | null {
  if (exchangeOffsetSec === null || !Number.isFinite(lastBarTime)) return null;
  const remaining = lastBarTime + timeframeSec - (nowMs / 1000 + exchangeOffsetSec);
  if (remaining <= 0 || remaining > timeframeSec + 60) return null;
  return remaining;
}
