const countFormatter = new Intl.NumberFormat('en-US');
const moneyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const rateFormatter = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateFormatter = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });

export const count = (value: number | null) => value === null ? 'Unavailable' : countFormatter.format(value);
export const money = (value: number | null) => value === null ? 'Unavailable' : moneyFormatter.format(value);
export const rate = (value: number | null) => value === null ? 'Unavailable' : rateFormatter.format(value);
export const latency = (value: number | null) => value === null ? 'Unavailable' : `${count(value)} ms`;
export const shortDate = (date: string) => dateFormatter.format(new Date(`${date}T00:00:00Z`));
export const humanize = (value: string) => value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ');

export function displayValue(value: unknown, field = ''): string {
  if (value === undefined) return 'Missing';
  if (value === null) return 'Unavailable';
  if (field === 'contribution' && typeof value === 'boolean') return value ? 'Included' : 'Suppressed';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (field === 'cost_usd') return money(value);
    if (field === 'p95_ms' || field === 'latency') return latency(value);
    if (field === 'errorRate') return rate(value);
    return count(value);
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}
