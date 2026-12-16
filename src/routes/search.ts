import { Router } from 'express';
import { pool } from '../db';
import { isIsoDate } from '../domain/dates';
import { classifyParty, isAgeList, type Party } from '../domain/party';
import { priceStay, toRatePeriod, type RatePeriod, type RateRow } from '../domain/pricing';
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

export interface SearchPage {
  total: number;
  page: number;
  pageSize: number;
  results: Result[];
}

interface AvailableRoom {
  hotel_id: number;
  hotel_name: string;
  stars: number;
  room_id: number;
  room_name: string;
  max_adults: number;
  nights: number;
}

async function availableRooms(cityId: number, party: Party, checkIn: string, checkOut: string) {
  const { rows } = await pool.query<AvailableRoom>(
    `SELECT h.id AS hotel_id, h.name AS hotel_name, h.stars,
            r.id AS room_id, r.name AS room_name, r.max_adults,
            ($3::date - $2::date) AS nights
     FROM hotels h
     JOIN rooms r ON r.hotel_id = h.id
     JOIN inventory i ON i.room_id = r.id
     WHERE h.city_id = $1
       AND r.max_adults >= $4::bigint
       AND r.max_children >= $5::bigint
       AND r.max_occupancy >= $6::bigint
       AND i.date >= $2::date AND i.date < $3::date
       AND i.allotment > 0
     GROUP BY h.id, r.id
     HAVING COUNT(*) = ($3::date - $2::date)`,
    [cityId, checkIn, checkOut, party.adults, party.children, party.occupancy],
  );
  return rows;
}

async function loadRates(roomIds: number[], checkIn: string, checkOut: string) {
  const { rows } = await pool.query<RateRow & { room_id: number }>(
    `SELECT room_id, start_date, end_date, price_per_night, currency
     FROM rate_periods
     WHERE room_id = ANY($1::int[])
       AND end_date >= $2::date AND start_date < $3::date`,
    [roomIds, checkIn, checkOut],
  );
  const rates = new Map<number, RatePeriod[]>();
  for (const row of rows) {
    const period = toRatePeriod(row);
    const roomRates = rates.get(row.room_id);
    if (roomRates) roomRates.push(period);
    else rates.set(row.room_id, [period]);
  }
  return rates;
}

export const searchRouter = Router();

/**
 * GET /hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&adults=2&childrenAges=1,6&sort=price&page=1&pageSize=20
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
    if (!Number.isSafeInteger(adults) || adults < 1) {
      return res.status(400).json({ error: 'adults must be a positive integer' });
    }

    const rawAges = req.query.childrenAges;
    let childrenAges: number[] = [];
    if (rawAges !== undefined && rawAges !== '') {
      if (typeof rawAges !== 'string' || !/^\d+(,\d+)*$/.test(rawAges)) {
        return res.status(400).json({ error: 'childrenAges must be comma-separated ages' });
      }
      childrenAges = rawAges.split(',').map(Number);
      if (!isAgeList(childrenAges)) {
        return res.status(400).json({ error: 'childrenAges must contain ages from 0 to 200' });
      }
    }

    const party = classifyParty(adults, childrenAges);
    const rooms = await availableRooms(cityId, party, checkIn, checkOut);
    if (!rooms.length) return res.json({ total: 0, page, pageSize, results: [] } satisfies SearchPage);

    const rates = await loadRates(rooms.map((room) => room.room_id), checkIn, checkOut);
    const bestByHotel = new Map<number, Result>();
    for (const room of rooms) {
      const price = priceStay(rates.get(room.room_id) ?? [], checkIn, checkOut, {
        children: party.children,
        maxAdults: room.max_adults,
      });
      if (!price) continue;

      const best = bestByHotel.get(room.hotel_id)?.cheapestOffer;
      if (best && (price.total > best.total || (price.total === best.total && room.room_id >= best.roomId))) continue;

      bestByHotel.set(room.hotel_id, {
        hotelId: room.hotel_id,
        name: room.hotel_name,
        stars: room.stars,
        cheapestOffer: { roomId: room.room_id, roomName: room.room_name, nights: room.nights, ...price },
      });
    }

    const results = [...bestByHotel.values()];
    results.sort((a, b) => {
      if (sort === 'stars') return a.stars - b.stars || a.hotelId - b.hotelId;
      if (sort === 'name') return a.name.localeCompare(b.name) || a.hotelId - b.hotelId;
      return a.cheapestOffer.total - b.cheapestOffer.total || a.hotelId - b.hotelId;
    });

    res.json({
      total: results.length,
      page,
      pageSize,
      results: results.slice((page - 1) * pageSize, page * pageSize),
    } satisfies SearchPage);
  }),
);
