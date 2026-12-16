import { Router } from 'express';
import { pool } from '../db';
import { isIsoDate, nightsBetween } from '../domain/dates';
import { priceStay, toRatePeriod, type RateRow } from '../domain/pricing';
import { handle } from '../http';

interface Offer {
  roomId: number;
  roomName: string;
  nights: number;
  total: number;
  currency: string;
}

interface Result {
  hotelId: number;
  name: string;
  stars: number;
  cheapestOffer: Offer;
}

export const searchRouter = Router();

/**
 * GET /hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&adults=2&sort=price&page=1&pageSize=20
 * sort: price (cheapest first), stars or name.
 */
searchRouter.get(
  '/hotels/search',
  handle(async (req, res) => {
    const cityId = Number(req.query.cityId);
    const checkIn = String(req.query.checkIn ?? '');
    const checkOut = String(req.query.checkOut ?? '');
    const adults = Number(req.query.adults ?? 2);
    const sort = String(req.query.sort ?? 'price');
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 20);

    if (!cityId || !isIsoDate(checkIn) || !isIsoDate(checkOut)) {
      return res.status(400).json({ error: 'cityId, checkIn and checkOut (YYYY-MM-DD) are required' });
    }
    if (checkIn >= checkOut) {
      return res.status(400).json({ error: 'checkOut must be after checkIn' });
    }

    const nights = nightsBetween(checkIn, checkOut);
    const orderBy = sort === 'price' ? 'id' : sort; // price is sorted below, once computed

    const { rows: hotels } = await pool.query<{ id: number; name: string; stars: number }>(
      `SELECT id, name, stars FROM hotels WHERE city_id = $1 ORDER BY ${orderBy}`,
      [cityId],
    );

    const results: Result[] = [];
    for (const hotel of hotels) {
      const { rows: rooms } = await pool.query<{ id: number; name: string; max_adults: number }>(
        'SELECT id, name, max_adults FROM rooms WHERE hotel_id = $1',
        [hotel.id],
      );

      let best: Offer | null = null;
      for (const room of rooms) {
        if (room.max_adults < adults) continue;

        const { rows: inventory } = await pool.query<{ date: string; allotment: number }>(
          'SELECT date, allotment FROM inventory WHERE room_id = $1 AND date >= $2 AND date < $3',
          [room.id, checkIn, checkOut],
        );
        const available = nights.every((night) => inventory.some((i) => i.date === night && i.allotment > 0));
        if (!available) continue;

        const { rows: rates } = await pool.query<RateRow>(
          `SELECT start_date, end_date, price_per_night, currency
           FROM rate_periods
           WHERE room_id = $1 AND end_date >= $2::date AND start_date < $3::date`,
          [room.id, checkIn, checkOut],
        );
        const price = priceStay(rates.map(toRatePeriod), checkIn, checkOut);
        if (!price) continue;

        if (!best || price.total < best.total) {
          best = { roomId: room.id, roomName: room.name, nights: nights.length, ...price };
        }
      }

      if (best) results.push({ hotelId: hotel.id, name: hotel.name, stars: hotel.stars, cheapestOffer: best });
    }

    if (sort === 'price') {
      results.sort((a, b) => a.cheapestOffer.total - b.cheapestOffer.total);
    }

    res.json({
      total: hotels.length,
      page,
      pageSize,
      results: results.slice((page - 1) * pageSize, page * pageSize),
    });
  }),
);
