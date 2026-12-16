CREATE TABLE cities (
  id           serial PRIMARY KEY,
  name         text    NOT NULL,
  country_code char(2) NOT NULL,
  timezone     text    NOT NULL
);

CREATE TABLE hotels (
  id         serial PRIMARY KEY,
  city_id    int      NOT NULL REFERENCES cities (id),
  name       text     NOT NULL,
  stars      smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rooms (
  id            serial PRIMARY KEY,
  hotel_id      int  NOT NULL REFERENCES hotels (id),
  name          text NOT NULL,
  max_adults    int  NOT NULL,
  max_children  int  NOT NULL,
  max_occupancy int  NOT NULL
);

-- Price of one room for one night, whoever sleeps in it.
CREATE TABLE rate_periods (
  id              serial PRIMARY KEY,
  room_id         int           NOT NULL REFERENCES rooms (id),
  start_date      date          NOT NULL,
  end_date        date          NOT NULL, -- inclusive
  price_per_night numeric(10,2) NOT NULL,
  currency        char(3)       NOT NULL DEFAULT 'EUR'
);

-- How many rooms of this type are still free on that night.
CREATE TABLE inventory (
  room_id   int  NOT NULL REFERENCES rooms (id),
  date      date NOT NULL,
  allotment int  NOT NULL,
  PRIMARY KEY (date, room_id)
);

CREATE TABLE bookings (
  id            serial PRIMARY KEY,
  room_id       int           NOT NULL REFERENCES rooms (id),
  check_in      date          NOT NULL,
  check_out     date          NOT NULL,
  adults        int           NOT NULL,
  children_ages int[]         NOT NULL DEFAULT '{}',
  total_price   numeric(10,2) NOT NULL,
  currency      char(3)       NOT NULL,
  created_at    timestamptz   NOT NULL DEFAULT now()
);
