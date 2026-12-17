export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount)) return "$0.00";
  const abs = Math.abs(amount);
  const decimals = abs > 0 && abs < 0.01 ? 4 : 2;
  return `${amount < 0 ? "-" : ""}$${abs.toFixed(decimals)}`;
}

/**
 * Formats a ratio [0..1] consistently with one decimal place by default (e.g. "87.0%").
 */
export function formatPercent(ratio: number, decimals = 1): string {
  if (!Number.isFinite(ratio)) return `0.${"0".repeat(decimals)}%`.replace(/\.%$/, "%");
  return `${(ratio * 100).toFixed(decimals)}%`;
}

/**
 * Formats millisecond durations consistently across metrics and tables:
 * integer ms under 1,000 ms (e.g. "4 ms", "280 ms") and seconds above 1,000 ms (e.g. "1.4 s", "7.6 s").
 */
export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0 ms";
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)} s`;
  }
  return `${String(Math.round(ms))} ms`;
}

export function getTimeGreeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
