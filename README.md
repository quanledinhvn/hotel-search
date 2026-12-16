# Hotel search: technical exercise

Thanks for taking the time. This is a small hotel search and booking API, a bit like what we work on every day.
It was written in a hurry and has been in production for a few months. You're joining the team that owns it.

**Time:** a few hours. Please don't spend much more: we'd rather see how you prioritize than a complete job.
**AI tools:** use whatever you'd use at work (Claude, Copilot, Cursor, ChatGPT…). We expect you to. What we look at is how you use them: what you check, what you accept and what you reject.

## Run it

You only need Docker.

```sh
docker compose up --build        # API and a small search page on http://localhost:3000
```

The first start seeds the database (about 30 s). Port 3000 taken? `API_PORT=3100 docker compose up --build`.
`docker compose down -v` resets the database to the seed.

Tests use a separate, temporary Postgres database.

```sh
docker compose -f docker-compose.test.yml run --build --rm api-test
docker compose -f docker-compose.test.yml run --build --rm --no-deps api-test npm run typecheck
docker compose -f docker-compose.test.yml down
```

## The code

- `src/routes/search.ts`: `GET /hotels/search?cityId=1&checkIn=2027-05-10&checkOut=2027-05-12&adults=2&sort=price&page=1`
- `src/routes/bookings.ts`: `POST /bookings { roomId, checkIn, checkOut, adults, childrenAges? }`
- `src/routes/catalog.ts`: `GET /cities`, `GET /hotels/:id`
- `src/domain/`: dates and pricing
- `db/init/`: schema and seed. Rates are per room and per night, whoever sleeps in the room. The seeded rates cover 2027.
- `public/index.html`: a bare search page, mainly for trying the API. Front-end polish isn't part of the exercise.

## What we'd like you to do

### 1. Reports from the team

These came in last week, roughly as they were written. Some may share a cause, and you may find problems nobody reported.

> **Support:** A customer booked the Double Standard at Hôtel des Arts from March 30 to April 2, 2027 and was charged 400 €. The hotel says that's wrong.

> **Sales:** Hôtel des Arts says its Double Standard is free from April 7 to April 10, but we don't show it. They're fully booked on the night of April 10, but the customer leaves that morning.

> **Ops:** We sold Le Petit Zinc's single room several times for the same nights. It only has one.

> **Product:** Searching Paris takes several seconds. Lisbon is fine.

> **Product:** The search page says "2503 hotels", but the pages run out long before that.

> **A developer:** The tests passed on my machine yesterday and fail today. I didn't change anything.

### 2. A feature: children

Travelers now want to search and book with children. Product's spec:

> The search and the booking take the ages of the children.
> A room fits the party when the adults fit `max_adults`, the children fit `max_children` and everyone fits `max_occupancy`.
> Children under 2 are infants: they don't count and they stay free.
> Children from 2 to 11 pay half price. From 12, they count as adults.

If something in the spec is unclear or doesn't fit the data, do what you think is right and write down what you assumed. In real life you'd ask, and we'd rather see the question than a guess you kept to yourself.

To search with children, pass `childrenAges=1,6` in the search query. To book, send `"childrenAges": [1, 6]` in the JSON body. The field is optional and accepts whole ages from 0 through 200. Both endpoints add half of the nightly room rate divided by the room's `max_adults` for each child aged 2–11. The combined surcharge is rounded to the nearest cent once per stay.

For example, search with `cityId=1&checkIn=2027-03-30&checkOut=2027-04-02&adults=2&childrenAges=1,6`. For those dates and guests, booking the Double Standard (`roomId: 1`) uses the same €425 total.

### 3. NOTES.md

Add a `NOTES.md` (one page is plenty):

- What you found, what you fixed, and what you deliberately left alone. Order it by what you'd fix first in production.
- The decisions and assumptions you made, especially about the spec.
- Where AI helped, and where it was wrong or misleading (an honest example is worth more than a clean story).
- What you'd do next with another day.

## Handing it in

Send a github repository (you can add lucas@decrock.me). Small commits with clear messages help us follow your reasoning.
