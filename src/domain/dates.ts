import { DAY_MS } from './constants';

export function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** The nights of a stay: the dates on which the guest sleeps at the hotel. */
export function nightsBetween(checkIn: string, checkOut: string): string[] {
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  const nights: string[] = [];
  for (let day = start; day < end; day += DAY_MS) {
    nights.push(new Date(day).toISOString().slice(0, 10));
  }
  return nights;
}
