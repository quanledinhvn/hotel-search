import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import type { Server } from 'node:http';
import { app } from '../src/app';
import { pool } from '../src/db';
import type { SearchPage } from '../src/routes/search';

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

  test('rejects malformed ages and non-integer adult counts', async () => {
    for (const childrenAges of ['1,,6', '-1', '2.5', '201', '6,']) {
      assert.equal((await searchHotels({ childrenAges })).status, 400);
    }
    const repeated = await fetch(`${baseUrl}/hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&childrenAges=1&childrenAges=6`);
    assert.equal(repeated.status, 400);
    for (const adults of ['0', '2.5', 'invalid']) {
      assert.equal((await searchHotels({ adults })).status, 400);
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
  let cityId: number | undefined;

  function book(input: { checkIn?: string; checkOut?: string; adults?: number; childrenAges?: unknown } = {}) {
    return fetch(`${baseUrl}/bookings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ roomId, checkIn, checkOut, adults: 2, ...input }),
    });
  }

  async function searchFixture(query: Record<string, string> = {}): Promise<SearchPage> {
    const response = await searchHotels({ cityId: String(cityId), checkIn, checkOut, ...query });
    assert.equal(response.status, 200);
    return response.json();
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
    const { rows: [fixture] } = await pool.query<{ city_id: number; room_id: number }>(
      `WITH city AS (
         INSERT INTO cities (name, country_code, timezone) VALUES ('Booking test city', 'FR', 'Europe/Paris')
         RETURNING id
       ), hotel AS (
         INSERT INTO hotels (city_id, name, stars) SELECT id, 'Booking test hotel', 3 FROM city RETURNING id
       ), room AS (
         INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
         SELECT id, 'Test Deluxe King', 2, 1, 3 FROM hotel RETURNING id
       )
       SELECT city.id AS city_id, room.id AS room_id FROM city, room`,
    );
    roomId = fixture.room_id;
    cityId = fixture.city_id;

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
    if (cityId === undefined) return;

    const { rows } = await pool.query<{ id: number }>(
      'SELECT r.id FROM rooms r JOIN hotels h ON h.id = r.hotel_id WHERE h.city_id = $1',
      [cityId],
    );
    const roomIds = rows.map(({ id }) => id);
    await pool.query('DELETE FROM bookings WHERE room_id = ANY($1::int[])', [roomIds]);
    await pool.query('DELETE FROM inventory WHERE room_id = ANY($1::int[])', [roomIds]);
    await pool.query('DELETE FROM rate_periods WHERE room_id = ANY($1::int[])', [roomIds]);
    await pool.query('DELETE FROM rooms WHERE id = ANY($1::int[])', [roomIds]);
    await pool.query('DELETE FROM hotels WHERE city_id = $1', [cityId]);
    await pool.query('DELETE FROM cities WHERE id = $1', [cityId]);
    roomId = undefined;
    cityId = undefined;
  });

  test('books a stay across two rate periods for €340 without checkout inventory', async () => {
    const response = await book();
    assert.equal(response.status, 201);
    const booking = await response.json();
    assert.equal(booking.room_id, roomId);
    assert.equal(booking.total_price, '340.00');
    assert.equal(booking.currency, 'EUR');
  });

  test('rejects invalid booking ages without writing a booking or decrementing inventory', async () => {
    const before = await inventory();
    for (const childrenAges of [null, '6', ['6'], [-1], [2.5], [201]]) {
      assert.equal((await book({ childrenAges })).status, 400);
    }
    assert.deepEqual(await bookings(), []);
    assert.deepEqual(await inventory(), before);
  });

  test('enforces each capacity limit separately in Search and Booking', async () => {
    const before = await inventory();
    for (const childrenAges of [[12], [2, 11]]) {
      assert.equal((await searchFixture({ childrenAges: childrenAges.join(',') })).total, 0);
      assert.equal((await book({ childrenAges })).status, 422);
    }
    await pool.query('UPDATE rooms SET max_children = 2 WHERE id = $1', [roomId]);
    assert.equal((await searchFixture({ childrenAges: '2,11' })).total, 0);
    assert.equal((await book({ childrenAges: [2, 11] })).status, 422);
    assert.deepEqual(await bookings(), []);
    assert.deepEqual(await inventory(), before);
  });

  for (const { adults, ages, total } of [
    { adults: 2, ages: [1, 6], total: 425 },
    { adults: 2, ages: [0, 1, 1, 0], total: 340 },
    { adults: 2, ages: [], total: 340 },
    { adults: 1, ages: [200], total: 340 },
  ]) {
    test(`quotes and books €${total} for ${adults} adults with ages [${ages}]`, async () => {
      const page = await searchFixture({ adults: String(adults), childrenAges: ages.join(',') });
      assert.equal(page.total, 1);
      assert.equal(page.results[0].cheapestOffer.roomId, roomId);
      assert.equal(page.results[0].cheapestOffer.total, total);
      const response = await book({ adults, childrenAges: ages });
      assert.equal(response.status, 201);
      const booking = await response.json();
      assert.equal(booking.total_price, total.toFixed(2));
      assert.equal(booking.adults, adults);
      assert.deepEqual(booking.children_ages, ages);
      assert.deepEqual(await inventory(), { '2027-03-30': 0, '2027-03-31': 0, '2027-04-01': 0 });
    });
  }

  test('chooses and sorts offers after child pricing and counts only eligible hotels', async () => {
    const { rows } = await pool.query<{ id: number; name: string }>(
      `WITH hotels_added AS (
         INSERT INTO hotels (city_id, name, stars)
         VALUES ($1, 'Competitor', 3), ($1, 'Adults only', 3)
         RETURNING id, name
       )
       INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
       SELECT hotel_id, 'Flexible room', 3, 1, 4 FROM rooms WHERE id = $2
       UNION ALL
       SELECT id, name, 2, CASE WHEN name = 'Competitor' THEN 1 ELSE 0 END, 3 FROM hotels_added
       RETURNING id, name`,
      [cityId, roomId],
    );
    for (const room of rows) {
      const rate = room.name === 'Flexible room' ? 105 : room.name === 'Competitor' ? 99 : 50;
      await pool.query(
        'INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night) VALUES ($1, $2, $2, $3)',
        [room.id, checkIn, rate],
      );
      await pool.query('INSERT INTO inventory (room_id, date, allotment) VALUES ($1, $2, 1)', [room.id, checkIn]);
    }

    const query = { checkOut: '2027-03-31' };
    const base = await searchFixture(query);
    assert.equal(base.total, 3);
    assert.equal(base.results[2].cheapestOffer.roomId, roomId);
    const withChild = await searchFixture({ ...query, childrenAges: '6' });
    assert.equal(withChild.total, 2);
    assert.deepEqual(
      withChild.results.map(({ cheapestOffer: { roomName, total } }) => ({ roomName, total })),
      [{ roomName: 'Flexible room', total: 122.5 }, { roomName: 'Competitor', total: 123.75 }],
    );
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

  test('quotes and books the same three nights across the Paris clock change', async () => {
    const stay = { checkIn: '2027-10-30', checkOut: '2027-11-02' };
    await pool.query(
      `INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
       VALUES ($1, '2027-10-30', '2027-11-01', 100)`,
      [roomId],
    );
    await pool.query(
      `INSERT INTO inventory (room_id, date, allotment)
       VALUES ($1, '2027-10-30', 1), ($1, '2027-10-31', 1), ($1, '2027-11-01', 1)`,
      [roomId],
    );

    const page = await searchFixture({ ...stay, childrenAges: '6' });
    assert.equal(page.total, 1);
    assert.equal(page.results[0].cheapestOffer.nights, 3);
    assert.equal(page.results[0].cheapestOffer.total, 375);

    const response = await book({ ...stay, childrenAges: [6] });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).total_price, '375.00');
    assert.deepEqual(await inventory('2027-10-30', '2027-11-01'), {
      '2027-10-30': 0,
      '2027-10-31': 0,
      '2027-11-01': 0,
    });
  });
});
