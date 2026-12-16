import { DAY_MS } from './constants';

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function formatDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** The nights of a stay: the dates on which the guest sleeps at the hotel. */
export function nightsBetween(checkIn: string, checkOut: string): string[] {
  const end = parseDate(checkOut);
  const nights: string[] = [];
  for (let day = parseDate(checkIn); day.getTime() < end.getTime(); day = new Date(day.getTime() + DAY_MS)) {
    nights.push(formatDate(day));
  }
  return nights;
}
