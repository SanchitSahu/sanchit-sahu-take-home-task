import type { CalendarDay } from './types.ts';

const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function parseCalendarDay(value: unknown): CalendarDay | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)
    || value.startsWith('0000-')) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  const day = date.getUTCDay();
  return { date: value, weekday: day === 0 ? 7 : day, dayName: dayNames[day]!, isWeekend: day === 0 || day === 6 };
}
