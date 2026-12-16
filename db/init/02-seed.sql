SELECT setseed(0.42);

INSERT INTO cities (id, name, country_code, timezone) VALUES
  (1, 'Paris',     'FR', 'Europe/Paris'),
  (2, 'Lisbon',    'PT', 'Europe/Lisbon'),
  (3, 'Marrakech', 'MA', 'Africa/Casablanca'),
  (4, 'Bangkok',   'TH', 'Asia/Bangkok');
SELECT setval('cities_id_seq', 4);

-- A few hotels we know well (support tickets and tests refer to them).
INSERT INTO hotels (id, city_id, name, stars) VALUES
  (1, 1, 'Hôtel des Arts',    3),
  (2, 1, 'Le Petit Zinc',     2),
  (3, 1, 'Grand Hôtel Opéra', 5);
SELECT setval('hotels_id_seq', 3);

INSERT INTO rooms (id, hotel_id, name, max_adults, max_children, max_occupancy) VALUES
  (1, 1, 'Double Standard', 2, 1, 3),
  (2, 1, 'Family Suite',    2, 2, 4),
  (3, 2, 'Single',          1, 0, 1),
  (4, 3, 'Deluxe King',     2, 1, 3);
SELECT setval('rooms_id_seq', 4);

INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night) VALUES
  (1, '2027-01-01', '2027-03-31', 100.00),
  (1, '2027-04-01', '2027-06-30', 140.00),
  (1, '2027-07-01', '2027-12-31', 120.00),
  (2, '2027-01-01', '2027-12-31', 210.00),
  (3, '2027-01-01', '2027-12-31',  79.90),
  (4, '2027-01-01', '2027-12-31', 450.00);

INSERT INTO inventory (room_id, date, allotment)
SELECT r.room_id, d::date,
       CASE WHEN r.room_id = 1 AND d::date = '2027-04-10' THEN 0 ELSE r.allotment END
FROM (VALUES (1, 3), (2, 2), (3, 1), (4, 3)) AS r (room_id, allotment)
CROSS JOIN generate_series(date '2027-01-01', date '2027-12-31', interval '1 day') AS d;

-- The rest of the catalog.
INSERT INTO hotels (city_id, name, stars)
SELECT CASE WHEN g <= 2500 THEN 1 WHEN g <= 2900 THEN 2 WHEN g <= 3200 THEN 3 ELSE 4 END,
       (ARRAY['Hôtel', 'Maison', 'Résidence', 'Villa', 'Palais', 'Auberge'])[1 + floor(random() * 6)::int]
         || ' '
         || (ARRAY['du Parc', 'des Lilas', 'Saint-Martin', 'Bellevue', 'du Port', 'des Remparts',
                   'Lumière', 'Azur', 'du Marché', 'des Oliviers'])[1 + floor(random() * 10)::int]
         || ' ' || g,
       1 + floor(random() * 5)::int
FROM generate_series(1, 3400) AS g;

INSERT INTO rooms (hotel_id, name, max_adults, max_children, max_occupancy)
SELECT h.id, t.name, t.max_adults, t.max_children, t.max_occupancy
FROM hotels h
CROSS JOIN (VALUES ('Single', 1, 0, 1), ('Double', 2, 1, 3), ('Family', 2, 2, 4))
  AS t (name, max_adults, max_children, max_occupancy)
WHERE h.id > 3
ORDER BY h.id;

WITH r AS (
  SELECT id, round((40 + random() * 260)::numeric, 2) AS base FROM rooms WHERE id > 4
)
INSERT INTO rate_periods (room_id, start_date, end_date, price_per_night)
SELECT r.id, p.start_date, p.end_date, round(r.base * p.factor, 2)
FROM r
CROSS JOIN (VALUES (date '2027-01-01', date '2027-03-31', 1.0),
                   (date '2027-04-01', date '2027-08-31', 1.3),
                   (date '2027-09-01', date '2027-12-31', 1.1))
  AS p (start_date, end_date, factor);

INSERT INTO inventory (room_id, date, allotment)
SELECT r.id, d::date, floor(random() * 6)::int
FROM rooms r
CROSS JOIN generate_series(date '2027-01-01', date '2027-12-31', interval '1 day') AS d
WHERE r.id > 4;

ANALYZE;
