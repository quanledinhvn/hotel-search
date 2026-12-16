# Hotel search exercise notes

## 1. What I found, fixed, and deliberately left alone

### Team reports in production priority order

1. **Ops — Le Petit Zinc’s single room was sold more than once for the same nights.**
   - **Cause.** Concurrent requests could both read the last unit before either decremented it.
   - **Fix — Make the booking and stock deduction atomic.** `POST /bookings` locks the inventory rows in date order with `FOR UPDATE`, checks stock for every night, and commits the stock deduction and booking insert together. A failure rolls back the transaction.
   - **Result.** Two requests for the last unit produced one `201` and one `409`. A failed insert restored stock. In the overlapping-stay test, the night requested only by the losing booking remained available.
2. **Support — Hôtel des Arts charged €400 for the Double Standard, March 30–April 2, 2027.**
   - **Cause.** Pricing counted checkout as a night and used the check-in rate throughout the stay.
   - **Fix — Charge the correct rate for each occupied night.** Updated the shared `priceStay()` function to stop at checkout and multiply each rate by the number of nights that fall in its rate period. It adds those amounts in integer cents.
   - **Result.** March 30 and 31 cost €100 each, and April 1 costs €140. April 2 is checkout. Search quoted **€340** for the seeded Double Standard, and a booking fixture with the same rates saved **€340.00**.
3. **Sales — Search omitted the Double Standard offer for April 7–10, 2027.**
   - **Cause.** The same inclusive-checkout bug made the sold-out night of April 10 block the offer.
   - **Fix — Exclude checkout from availability checks.** The inventory queries in Search and Booking now require `date >= checkIn` and `date < checkOut`. The shared `nightsBetween()` helper also stops before checkout, so Booking expects inventory for April 7–9.
   - **Result.** Search returned the Double Standard for checkout on April 10. A booking fixture with April 10 sold out returned `201`. A later UTC calendar-day fix also let Search and Booking agree on three occupied nights across the Paris clock change.
4. **Product — Paris search took several seconds, while Lisbon was faster.**
   - **Cause.** Search made sequential room, inventory, and rate queries for individual hotels and rooms before slicing the page.
   - **Fix — Replace repeated Search queries with two batch queries.** `availableRooms()` finds rooms with stock on every occupied night in one query. `loadRates()` fetches the relevant rate periods for those rooms in a second query.
   - **Result.** Paris went from **10,402 queries at 6,456–6,805 ms** to **2 at 30–118 ms**. Lisbon went from **1,675 queries at 1,006–1,056 ms** to **2 at 11–13 ms**.
   - **Benchmark scope.** Four local Docker runs per city and version before the children feature, using the same seed and a May 10–12, 2027 stay for two adults with page size 20.
5. **Product — The page showed 2,503 Paris hotels but ran out of results early.**
   - **Cause.** `total` counted all city hotels while the page contained only hotels with an eligible offer.
   - **Fix — Return the matching hotel count in `total`.** Search sets `total` to the number of hotels with an eligible offer before slicing the results for the requested page.
   - **Result.** The benchmark request reported **2,257 matching hotels**. Integration tests verified the same filtered total on the first, last, and out-of-range pages.
6. **Developer — Tests passed one day and failed the next with no code change.**
   - **Cause found in the suite.** Booking tests reused the same seeded room and dates, consuming stock across runs.
   - **Fix — Isolate booking test data.** `docker-compose.test.yml` starts a dedicated Postgres database. In `test/api.test.ts`, `beforeEach` creates a unique room for each booking test and `afterEach` removes its data.
   - **Result.** The seven-test suite passed four runs on the same test database and two concurrent runs. An intentional assertion failure still cleaned up the fixture and preserved seed stock.

### Verification and deferred work

- **Full suite.** The latest recorded run of the README Docker commands passed **38 tests** and typechecking.
- **Input validation.** Strict calendar validation and remaining API input checks are pending.
- **Price bounds.** Search and Booking still need a shared upper price limit.
- **Currency.** Ordering offers across currencies awaits a Product decision.
- **Indexes.** Changes await query plans on larger datasets or longer stays.
- **Frontend.** The child ages field was added. Visual polish stayed outside the exercise scope.

## 2. Decisions and assumptions

- **Input**
  - `childrenAges` is optional. Search takes a comma-separated query value such as `childrenAges=1,6`. Booking takes a JSON array such as `"childrenAges": [1, 6]`.
  - `GET /hotels/search` and `POST /bookings` accept integer ages from 0 to 200 inclusive.
  - Booking stores the submitted ages and adult count.
- **Capacity**
  - Ages 0–1 stay free and are exempt from all capacity limits. There is no separate infant limit.
  - Ages 2–11 count toward `max_children` and `max_occupancy`.
  - Ages 12+ count toward `max_adults` and `max_occupancy`.
  - `GET /hotels/search` and `POST /bookings` require at least one submitted adult.
- **Pricing assumptions**
  - Rates are per room. I used `nightly room rate ÷ max_adults` as the implied adult share.
  - Each child aged 2–11 adds half that share per occupied night. Ages 12+ add no surcharge.
  - `GET /hotels/search` and `POST /bookings` round the combined surcharge to the nearest cent once per stay.
- **Questions for Product**
  - Since rates are per room, what amount should the 50% charge for each child aged 2–11 be based on, and how should that amount be calculated?
  - Is there a limit on how many children can stay in one room? If so, what is the limit, and does it vary by age group or room type?
  - Should parties with no submitted adult qualify if some guests are 12 or older?

## 3. Where AI helped and where it was wrong

- **Helped**
  - AI traced all six reports through the routes, seed data, and tests. It caught a mismatch where Booking counted checkout but the inventory query excluded it.
  - AI helped batch Search queries and verify the Paris benchmark through HTTP. The query count fell from 10,402 to 2.
- **Wrong**
  - AI suggested charging each child half the room rate. I used half the estimated price of one adult instead.
  - AI initially kept the capacity filter in TypeScript. After I questioned that choice, we moved the filter into SQL so the database could exclude rooms that were too small.
  - AI’s first edge-case check failed when PostgreSQL could not infer a parameter type in the test setup. I cast the parameter to `int` and reran the check.

## 4. What I would do with another day

- **Validate dates first.** Reject impossible dates before querying the database. An impossible date caused a Search `500` in testing.
- **Validate other API inputs.** Reject malformed IDs and pagination values before querying the database.
- **Align price limits.** Enforce a shared bound before quoting or reserving. An extreme price returned by Search failed when Booking tried to save it.
- **Confirm pricing policy.** Resolve the open child pricing and cross-currency questions with Product.
- **Profile Search.** Measure longer stays and inspect query plans on larger datasets before adding indexes.
