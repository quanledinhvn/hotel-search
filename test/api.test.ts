import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { Server } from 'node:http';
import { app } from '../src/app';
import { pool } from '../src/db';

assert.ok(
  process.env.TEST_DATABASE_URL && process.env.DATABASE_URL === process.env.TEST_DATABASE_URL,
  'Run API tests through docker-compose.test.yml with DATABASE_URL set to TEST_DATABASE_URL',
);

let server: Server | undefined;
let baseUrl: string;

before(async () => {
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  try {
    const listeningServer = server;
    if (listeningServer?.listening) {
      await new Promise<void>((resolve, reject) => {
        listeningServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  } finally {
    await pool.end();
  }
});

function searchHotels(query: Record<string, string> = {}) {
  const params = new URLSearchParams({
    cityId: '1',
    checkIn: '2027-05-10',
    checkOut: '2027-05-12',
    adults: '2',
    ...query,
  });
  return fetch(`${baseUrl}/hotels/search?${params}`);
}

describe('GET /hotels/search', () => {
  interface SearchPage {
    total: number;
    results: {
      hotelId: number;
      name: string;
      stars: number;
      cheapestOffer: { roomId: number; roomName: string; nights: number; total: number; currency: string };
    }[];
  }

  async function getPage(query: Record<string, string> = {}): Promise<SearchPage> {
    const response = await searchHotels(query);
    assert.equal(response.status, 200);
    return response.json();
  }

  test('finds Hôtel des Arts in Paris with a large page size', async () => {
    const { results } = await getPage({ pageSize: '1000' });
    assert.ok(results.some(({ hotelId }) => hotelId === 1));
  });

  test('rejects checkout on or before check-in', async () => {
    for (const checkOut of ['2027-05-10', '2027-05-09']) {
      const response = await searchHotels({ checkOut });
      assert.equal(response.status, 400);
    }
  });

  test('returns one offer for Hôtel des Arts at the cheaper cross-season price', async () => {
    const { results } = await getPage({ checkIn: '2027-03-30', checkOut: '2027-04-02', pageSize: '2503' });
    const offers = results.filter(({ hotelId }) => hotelId === 1).map(({ cheapestOffer }) => cheapestOffer);
    assert.deepEqual(offers, [{ roomId: 1, roomName: 'Double Standard', nights: 3, total: 340, currency: 'EUR' }]);
  });

  test('checks sold-out inventory only when the guest stays that night', async () => {
    const checkIn = '2027-04-07';
    const [checkoutOnSoldOutDate, stayingOnSoldOutDate] = await Promise.all(
      ['2027-04-10', '2027-04-11'].map((checkOut) => getPage({ checkIn, checkOut, pageSize: '2503' })),
    );
    assert.equal(checkoutOnSoldOutDate.results.find(({ hotelId }) => hotelId === 1)?.cheapestOffer.roomId, 1);
    assert.equal(stayingOnSoldOutDate.results.find(({ hotelId }) => hotelId === 1)?.cheapestOffer.roomId, 2);
  });

  test('excludes a priced room with an inventory gap', async () => {
    const { rows: [fixture] } = await pool.query<{ city_id: number; hotel_id: number; room_id: number }>(
      `WITH city AS (
         INSERT INTO cities (name, country_code, timezone) VALUES ('Test city', 'FR', 'Europe/Paris') RETURNING id
       ), hotel AS (
         INSERT INTO hotels (city_id, name, stars) SELECT id, 'Test hotel', 3 FROM city RETURNING id
       ), room AS (
         INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
         SELECT id, 'Test room', 2, 0, 2 FROM hotel RETURNING id
       )
       SELECT city.id AS city_id, hotel.id AS hotel_id, room.id AS room_id FROM city, hotel, room`,
    );
    const room = [fixture.room_id];
    const query = { cityId: String(fixture.city_id), checkOut: '2027-05-13' };

    try {
      await pool.query(
        `INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
         VALUES ($1, '2027-05-10', '2027-05-12', 100)`,
        room,
      );
      await pool.query(
        `INSERT INTO inventory (room_id, date, allotment) VALUES ($1, '2027-05-10', 1), ($1, '2027-05-12', 1)`,
        room,
      );
      assert.deepEqual(await getPage(query), { total: 0, page: 1, pageSize: 20, results: [] });

      await pool.query("INSERT INTO inventory (room_id, date, allotment) VALUES ($1, '2027-05-11', 1)", room);
      const fullStay = await getPage(query);
      assert.equal(fullStay.total, 1);
      assert.equal(fullStay.results[0].cheapestOffer.roomId, fixture.room_id);
    } finally {
      await pool.query('DELETE FROM inventory WHERE room_id = $1', room);
      await pool.query('DELETE FROM rate_periods WHERE room_id = $1', room);
      await pool.query('DELETE FROM rooms WHERE id = $1', room);
      await pool.query('DELETE FROM hotels WHERE id = $1', [fixture.hotel_id]);
      await pool.query('DELETE FROM cities WHERE id = $1', [fixture.city_id]);
    }
  });

  test('reports the same filtered total on the first, final and out-of-range pages', async () => {
    const full = await getPage({ pageSize: '2503' });
    assert.equal(full.total, full.results.length);
    assert.equal(full.total, new Set(full.results.map(({ hotelId }) => hotelId)).size);
    assert.ok(full.total > 1000 && full.total < 2503);

    const pageSize = 1000;
    const lastPage = Math.ceil(full.total / pageSize);
    const [first, last, beyond] = await Promise.all(
      [1, lastPage, lastPage + 1].map((page) => getPage({ page: String(page), pageSize: String(pageSize) })),
    );
    assert.deepEqual([first.total, last.total, beyond.total], [full.total, full.total, full.total]);
    assert.deepEqual(first.results, full.results.slice(0, pageSize));
    assert.deepEqual(last.results, full.results.slice((lastPage - 1) * pageSize));
    assert.deepEqual(beyond.results, []);
  });

  test('sorts results by price, stars or name before slicing the page', async () => {
    const cityId = '2';
    const { results } = await getPage({ cityId, pageSize: '400' });
    const comparators = {
      price: (a: typeof results[number], b: typeof results[number]) => a.cheapestOffer.total - b.cheapestOffer.total,
      stars: (a: typeof results[number], b: typeof results[number]) => a.stars - b.stars,
      name: (a: typeof results[number], b: typeof results[number]) => a.name.localeCompare(b.name),
    };

    for (const [sort, compare] of Object.entries(comparators)) {
      const page = await getPage({ cityId, sort });
      const expected = [...results].sort((a, b) => compare(a, b) || a.hotelId - b.hotelId).slice(0, 20);
      assert.deepEqual(page.results, expected);
    }
  });
});

describe('POST /bookings', () => {
  const checkIn = '2027-03-30';
  const checkOut = '2027-04-02';
  let roomId: number | undefined;

  function book(stay = { checkIn, checkOut }) {
    return fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId, adults: 2, ...stay }),
    });
  }

  async function inventory(from = checkIn, through = '2027-04-01') {
    const { rows } = await pool.query<{ date: string; allotment: number }>(
      'SELECT date, allotment FROM inventory WHERE room_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date',
      [roomId, from, through],
    );
    return Object.fromEntries(rows.map(({ date, allotment }) => [date, allotment]));
  }

  async function bookings() {
    const { rows } = await pool.query<{ check_in: string; check_out: string }>(
      'SELECT check_in, check_out FROM bookings WHERE room_id = $1 ORDER BY id',
      [roomId],
    );
    return rows;
  }

  beforeEach(async () => {
    const { rows: [room] } = await pool.query<{ id: number }>(
      `INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
       VALUES (3, 'Test Deluxe King', 2, 1, 3)
       RETURNING id`,
    );
    roomId = room.id;

    await pool.query(
      `INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
       VALUES ($1, '2027-01-01', '2027-03-31', 100),
              ($1, '2027-04-01', '2027-06-30', 140)`,
      [roomId],
    );
    await pool.query(
      `INSERT INTO inventory (room_id, date, allotment)
       SELECT $1, night::date, 1
       FROM generate_series($2::date, $3::date - 1, interval '1 day') AS nights(night)`,
      [roomId, checkIn, checkOut],
    );
  });

  afterEach(async () => {
    if (roomId === undefined) return;

    await pool.query('DELETE FROM bookings WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM inventory WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM rate_periods WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM rooms WHERE id = $1', [roomId]);
    roomId = undefined;
  });

  test('books a stay across two rate periods for €340 without checkout inventory', async () => {
    const response = await book();
    assert.equal(response.status, 201);
    const booking = await response.json();
    assert.equal(booking.room_id, roomId);
    assert.equal(booking.total_price, '340.00');
    assert.equal(booking.currency, 'EUR');
  });

  test('rejects checkout on or before check-in', async () => {
    for (const invalidCheckout of [checkIn, '2027-03-29']) {
      const response = await book({ checkIn, checkOut: invalidCheckout });
      assert.equal(response.status, 400);
    }
  });

  test('sells the last room only once when two requests arrive together', async () => {
    const responses = await Promise.all([book(), book()]);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
    assert.deepEqual(await bookings(), [{ check_in: checkIn, check_out: checkOut }]);
    assert.deepEqual(await inventory(), { '2027-03-30': 0, '2027-03-31': 0, '2027-04-01': 0 });
  });

  test('leaves the losing request’s exclusive night available on overlapping stays', async () => {
    const firstStay = { checkIn, checkOut: '2027-04-01' };
    const secondStay = { checkIn: '2027-03-31', checkOut };
    const [first, second] = await Promise.all([book(firstStay), book(secondStay)]);
    assert.deepEqual([first.status, second.status].sort(), [201, 409]);

    const winner = first.status === 201 ? firstStay : secondStay;
    assert.deepEqual(await bookings(), [{ check_in: winner.checkIn, check_out: winner.checkOut }]);
    assert.deepEqual(await inventory(), {
      '2027-03-30': first.status === 201 ? 0 : 1,
      '2027-03-31': 0,
      '2027-04-01': second.status === 201 ? 0 : 1,
    });
  });

  for (const unavailableNight of ['missing', 'sold out'] as const) {
    test(`leaves bookings and inventory unchanged when a middle night is ${unavailableNight}`, async () => {
      const sql = unavailableNight === 'missing'
        ? 'DELETE FROM inventory WHERE room_id = $1 AND date = $2'
        : 'UPDATE inventory SET allotment = 0 WHERE room_id = $1 AND date = $2';
      await pool.query(sql, [roomId, '2027-03-31']);
      const before = await inventory();

      assert.equal((await book()).status, 409);
      assert.deepEqual(await bookings(), []);
      assert.deepEqual(await inventory(), before);
    });
  }

  test('restores inventory when the booking total exceeds the stored amount range', async () => {
    await pool.query('UPDATE rate_periods SET price_per_night = 50000000 WHERE room_id = $1', [roomId]);
    const before = await inventory();

    assert.equal((await book()).status, 500);
    assert.deepEqual(await bookings(), []);
    assert.deepEqual(await inventory(), before);
  });

  test('returns the rate error when both rates and inventory are missing', async () => {
    await pool.query('DELETE FROM rate_periods WHERE room_id = $1', [roomId]);
    await pool.query('DELETE FROM inventory WHERE room_id = $1', [roomId]);

    const response = await book();
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'No rate for these dates' });
    assert.deepEqual(await bookings(), []);
    assert.deepEqual(await inventory(), {});
  });

  test('books April 7–10 when the checkout night is sold out', async () => {
    await pool.query(
      `INSERT INTO inventory (room_id, date, allotment) VALUES
       ($1, '2027-04-07', 1), ($1, '2027-04-08', 1), ($1, '2027-04-09', 1), ($1, '2027-04-10', 0)`,
      [roomId],
    );

    assert.equal((await book({ checkIn: '2027-04-07', checkOut: '2027-04-10' })).status, 201);
    assert.deepEqual(await bookings(), [{ check_in: '2027-04-07', check_out: '2027-04-10' }]);
    assert.deepEqual(await inventory('2027-04-07', '2027-04-10'), {
      '2027-04-07': 0,
      '2027-04-08': 0,
      '2027-04-09': 0,
      '2027-04-10': 0,
    });
  });
});
