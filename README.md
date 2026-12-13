# bear-swap

Students post the discussion or lab section they have and the sections they would take. The matcher finds 2-cycles and 3-cycles among the open listings, then keeps a disjoint set so the same listing is never used in two swaps.

Rooms, sections, and listings live in a local SQLite file. You can create a room, share a join code, and load two fictional CS 61B discussion rosters. `POST /api/rooms/:code/match` saves the chosen cycles as proposed swaps. The people in a cycle confirm or decline it from the room page.

## The problem

Section swaps usually live in a chat thread. Two people who want each other's time can sort that out. A three-person rotation is harder to see, and nothing stops two trades from both depending on the same seat. bear-swap is a room for one class where those listings sit together and the conflicts are computed.

The app does not talk to CalCentral or SIS, and it does not change enrollment. A proposed swap stays pending until everyone in it confirms, or until someone declines.

## Cycle matching

Open listings are the nodes of a directed graph. There is an edge from A to B when B's section is one of A's wants.

- A **2-cycle** is a mutual swap: A wants B's section and B wants A's.
- A **3-cycle** is a rotation: A wants B, B wants C, and C wants A.
- Selection is **disjoint**. Once a listing is in a chosen cycle, it is not used again. Prefer the set that swaps more people, and break ties the same way every time, so the same graph always yields the same proposal.

Alice has discussion 101 and wants 102, Bob has 102 and wants 103, Cara has 103 and wants 101. That is one 3-cycle. All three move, and nobody is booked twice.

`src/lib/matcher.ts` lists every 2-cycle and 3-cycle, then keeps the disjoint set that moves the most people. Two trades of two beat one rotation of three. When those counts match, each cycle is written starting at its smallest listing id. The cycles are sorted, and the set that comes first is kept. The same listings always produce the same proposals.

## Data model

`better-sqlite3` opens `data/bear-swap.sqlite` (gitignored). Tests use an in-memory database, so `npm test` does not create that file and does not need a network.

- `rooms` has a display name and a unique join code. A code is 6 characters. The alphabet skips `0`, `1`, `I`, and `O`, so a code read off a screen is harder to mistype.
- `sections` belong to one room. The label is whatever the class calls that discussion or lab, for example `101 · Tue 9:00-10:00`.
- `members` records someone who created or joined a room. The session cookie names that member.
- `listings` are one person in a room: the section they have, and the sections they would take. Each wanted section is a row in `listing_wants`. A listing has to name at least one, and it cannot name the section they already have. Withdrawing one sets `withdrawn_at`. Open listings are the ones where that is still null and the listing is not in a committed swap. A committed listing stays in the table, but it is no longer returned as open. Listings loaded by the seed have no member, so the API will not edit them. A swap made only of those rows cannot be confirmed, because no session owns them.
- `swaps` is a trade in a room. Matching inserts it with status `proposed`, which the room page shows as pending. It becomes `committed` when every person in the cycle has confirmed, and `declined` if anyone declines. The row stays either way.
- `swap_members` is one listing in that trade, stored in cycle order. The first member is the listing with the smallest id. A listing that is already in a proposed or committed swap is skipped on the next match. Declining releases those listings, and the next match can use them again.
- `swap_decisions` is one confirm or decline for a listing in a swap. Confirming twice does not insert a second row. After you confirm, you cannot decline that swap.
- `swap_events` is an append-only log of proposals and decisions. A row is written when a swap is proposed, when someone confirms, when someone declines, and when the swap commits. Nothing updates or deletes these rows. Triggers reject both, and deleting a room leaves the log in place.

`POST /api/rooms` with `{ "name", "sections" }` creates a room and returns it, including the join code. `POST /api/rooms/join` with `{ "code" }` returns the room, its sections, and its open listings. A malformed code is a 400. A code that matches the shape but not a room is a 404. The home page posts to the same handlers.

Creating or joining a room sets an httpOnly cookie named `bear_session`. The value is the member id and the room id, signed with HMAC-SHA256 using `SESSION_SECRET`. When that variable is unset, the server uses `bear-swap-dev-session-secret`. That default is only for local development, and it is also written in `.env.example`. Set a long random value before you deploy. The cookie is `SameSite=Lax` and lasts 30 days. It is marked `Secure` when `NODE_ENV` is `production`. Joining again replaces the cookie with a new member, which does not own listings from the previous session.

The listing routes expect that cookie. No cookie is a 401. A cookie that does not verify, or names a member who is gone, is a 401. A cookie for a different room is a 403.

`GET /api/rooms/:code/listings` returns `{ "listings" }`, the open ones only.

`POST /api/rooms/:code/listings` with `{ "displayName", "have", "wants" }` posts a listing for the signed-in member and returns it with status 201. `have` has to be one section in the room. `wants` has to be a non-empty list of room sections, with no duplicates, and it cannot include `have`.

`PATCH /api/rooms/:code/listings/:id` takes the same JSON and replaces the listing. Only the member who posted it can do this.

`POST /api/rooms/:code/listings/:id/withdraw` withdraws it. The same ownership rule applies. Withdrawing twice is a 400. An unknown room or listing id is a 404. A bad body, a bad join code, or a listing id that is not a number is a 400.

`POST /api/rooms/:code/match` takes no body. It needs the same session cookie as the listing routes, and a missing, bad, or wrong-room session fails the same way. A bad join code is a 400. An unknown room is a 404.

The route reads the open listings, skips any that already sit in a proposed or committed swap, and stores the cycles the matcher picked. The response is `{ "swaps" }`, every swap in the room, including declined and committed ones. Each one has `id`, `status` (`"proposed"`, `"committed"`, or `"declined"`), and `members` in cycle order. A member has `listingId`, `displayName`, `have`, `decision` (`"pending"`, `"confirmed"`, or `"declined"`), and `yours` (true when the signed-in member posted that listing). In that order, each person would take the next member's section, and the last would take the first. Calling it again returns those swaps and does not insert a second copy of a held listing. If nothing forms a 2-cycle or a 3-cycle, and nothing was stored before, `swaps` is empty.

`GET /api/rooms/:code/swaps` returns that same `{ "swaps" }` list. It needs the room session and does not run the matcher. A room with nothing proposed returns `{ "swaps": [] }`.

`POST /api/rooms/:code/swaps/:id/confirm` and `POST /api/rooms/:code/swaps/:id/decline` need that session too. Only someone who posted a listing in the swap can call them. Another member of the room gets a 403. A bad swap id is a 400. An unknown id is a 404.

A confirm is stored for that person's listing. The swap stays `proposed` until every listing in the cycle has confirmed. The commit is an `UPDATE` that matches only a `proposed` row, inside an immediate transaction, and the commit event is written only when that update changes a row. Two confirms that finish the cycle cannot commit it twice. Confirming again returns the committed swap and does not write another commit. Those listings then drop out of the open list.

A decline sets the swap to `declined` and releases its listings, so a later match can propose them again. Declining a swap you already confirmed is a 400. So is declining one that is already committed, or confirming one that was declined.

## Room page

Create a room or join one from the home page. That opens the room: the join code, a form for your listing, the open listings, and any proposed swaps.

The form posts to the listing API. A listing you posted from this browser can be edited or withdrawn. If the API rejects the body, the message shows on the form. Other people's listings, including the ones loaded by the seed, stay read-only.

Find swaps calls `POST /api/rooms/:code/match`. A mutual trade is shown as `A <-> B`. A rotation is shown as `A -> B -> C -> A`. Each card names the section that person has, the one they would take, and whether the swap is pending, committed, or declined. If your listing is in a pending swap and you have not decided, the card has Confirm and Decline. After you confirm, it says it is waiting on the others. If nothing lines up, the page says so.

## Seed

The seed is two made-up CS 61B discussion rosters. None of the names are real students.

| Join code | Room | What it contains |
| --- | --- | --- |
| `CEDAR2` | CS 61B discussions (Cedar) | Sections 101–105, six listings |
| `ASPEN4` | CS 61B discussions (Aspen) | Sections 201–204, five listings |

```bash
npm run seed
```

That writes the rosters into `data/bear-swap.sqlite`. Run it again and those two rooms are replaced. Rooms you created yourself stay put. Join either code from the home page after the dev server is running.

## Run locally

No accounts and no paid APIs. The session cookie is signed locally. `SESSION_SECRET` is optional here: leave it unset and the dev default from `.env.example` is used. From a clone:

```bash
npm ci
npm run seed
npm run dev
```

Open http://localhost:3000. Join a code or create a room, then post a listing from the room page. `npm run seed` is optional if you only want to create a room yourself.

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs the Vitest suite once and exits. It does not need a network. CI uses Node.js 22 and runs lint, typecheck, tests, and the production build on every push and pull request.

The database file stays on the machine you ran the app on. Matching reads and writes that same file. Nothing here calls a paid API.

## License

MIT. Copyright Advait Sharma. See [LICENSE](LICENSE).
