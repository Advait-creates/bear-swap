# bear-swap

bear-swap is a web app for swapping discussion or lab sections inside one UC Berkeley class. Someone posts the section they have and the sections they would take. The app looks for two people who want each other's time, and for three people who can rotate, then keeps a set of those trades that does not use the same listing twice.

Section swaps usually live in a chat thread. A two-person trade is easy to see there. A three-person rotation is not, and nothing stops two trades from both depending on the same seat. A room in bear-swap is one class: the listings sit together, and the conflicts are computed.

The app does not talk to CalCentral or SIS, and it does not change anyone's enrollment. A proposed swap stays pending until everyone in it confirms, or until someone declines. After a swap commits, the people in that cycle see each other's contact handles and a short CalCentral checklist. They still have to go swap the section themselves.

## Features

- Create a course room, join one with a 6-character code, or open a shared `/rooms/[code]` link.
- Post the section you have, the sections you would take, and a contact handle. Edit or withdraw your own listing.
- Find a disjoint set of 2-cycles and 3-cycles.
- Confirm or decline a proposed swap. It commits when every person in the cycle confirms. A decline puts those listings back up for another match.
- Contact handles stay private on open listings and pending proposals. After a commit, only the people in that cycle see them.
- An append-only `swap_events` log of proposals, confirms, declines, and commits.
- A signed session cookie. No accounts and no paid APIs.
- Two fictional CS 61B discussion rooms, loaded by `npm run seed` or the Cedar demo button.

## How matching works

Open listings are the nodes of a directed graph. There is an edge from A to B when B's section is one of A's wants.

- A **2-cycle** is a mutual swap: A wants B's section and B wants A's.
- A **3-cycle** is a rotation: A wants B, B wants C, and C wants A.
- Selection is **disjoint**. Once a listing is in a chosen cycle, it is not used again. The matcher prefers the set that swaps more people, and it breaks ties the same way every time, so the same graph always yields the same proposal.

Alice has discussion 101 and wants 102, Bob has 102 and wants 103, Cara has 103 and wants 101. That is one 3-cycle. All three move, and nobody is booked twice.

`src/lib/matcher.ts` lists every 2-cycle and 3-cycle, then keeps the disjoint set that moves the most people. Two trades of two beat one rotation of three. When those counts match, each cycle is written starting at its smallest listing id. The cycles are sorted, and the set that comes first is kept.

A listing that is already in a proposed or committed swap is skipped on the next match. Declining releases those listings. A committed listing stays in the table, but it leaves the open list.

## Architecture

The browser talks to Next.js route handlers. Those handlers read and write PostgreSQL. On Vercel the database is Neon, reached with `DATABASE_URL`. Locally, and in tests, the same SQL runs in-process through PGlite when `DATABASE_URL` is unset. The session cookie is an HMAC of the member id and the room id. Matching and confirming both run in a Postgres transaction.

```mermaid
flowchart LR
  subgraph browser [Browser]
    home[Home page]
    room[Room page]
  end

  subgraph server [Next.js server]
    routes[Route handlers]
    match[Cycle matcher]
    decide[Confirm and decline]
  end

  cookie[Signed session cookie]
  postgres[(PostgreSQL)]

  home --> routes
  room --> routes
  routes --> cookie
  routes --> match
  routes --> decide
  match --> postgres
  decide --> postgres
  routes --> postgres
```

The first request creates the tables if they are missing, so a fresh Neon database works with no manual migration. Rooms, sections, members, listings, swaps, decisions, and the `swap_events` audit log live there. Tests use an in-memory PGlite database, so `npm test` does not need a Postgres server.

- `rooms` has a display name and a unique join code. A code is 6 characters. The alphabet skips `0`, `1`, `I`, and `O`, so a code read off a screen is harder to mistype.
- `sections` belong to one room. The label is whatever the class calls that discussion or lab, for example `101 · Tue 9:00-10:00`.
- `members` records someone who created, joined, or opened a room link. The session cookie names that member.
- `listings` are one person in a room: the section they have, the sections they would take, and a contact handle. Each wanted section is a row in `listing_wants`. A listing has to name at least one, and it cannot name the section they already have. Withdrawing one sets `withdrawn_at`. Listings loaded by the seed have no member, so the API will not edit them, and a swap made only of those rows cannot be confirmed.
- `swaps` starts as `proposed`. It becomes `committed` when every person in the cycle has confirmed, and `declined` if anyone declines. The row stays either way.
- `swap_members` is one listing in that trade, stored in cycle order. The first member is the listing with the smallest id.
- `swap_decisions` is one confirm or decline for a listing in a swap. Confirming twice does not insert a second row. After you confirm, you cannot decline that swap.
- `swap_events` is append-only. A row is written when a swap is proposed, when someone confirms, when someone declines, and when the swap commits. Triggers reject updates and deletes. Deleting a room leaves the log in place, because the log has no foreign keys.

Confirm and decline lock the swap row with `SELECT ... FOR UPDATE` inside a transaction. The commit is an `UPDATE` that matches only a `proposed` row. The commit event is written only when that update changes a row, so two confirms that finish the cycle cannot commit it twice.

## Privacy

A listing's contact handle is stored with the listing. Open listings and pending or declined swaps do not return other people's contacts. You can see the contact on your own listing so you can edit it. After a swap is `committed`, the people in that cycle see every participant's contact handle and a short CalCentral checklist. Someone else in the same room does not.

## API

| Method | Path | What it does |
| --- | --- | --- |
| `POST` | `/api/rooms` | Create a room from `{ "name", "sections" }` |
| `POST` | `/api/rooms/join` | Join with `{ "code" }` |
| `GET` | `/api/rooms/:code` | Open a room link, issuing a session if needed |
| `POST` | `/api/demo` | Seed the Cedar demo if needed and open it |
| `GET` | `/api/rooms/:code/listings` | Open listings |
| `POST` | `/api/rooms/:code/listings` | Post `{ "displayName", "contact", "have", "wants" }` |
| `PATCH` | `/api/rooms/:code/listings/:id` | Replace your listing |
| `POST` | `/api/rooms/:code/listings/:id/withdraw` | Withdraw your listing |
| `POST` | `/api/rooms/:code/match` | Propose a disjoint set of swaps |
| `GET` | `/api/rooms/:code/swaps` | List swaps, without running the matcher |
| `POST` | `/api/rooms/:code/swaps/:id/confirm` | Confirm your seat in a swap |
| `POST` | `/api/rooms/:code/swaps/:id/decline` | Decline a swap and release its listings |

Creating, joining, opening a room link, or opening the demo sets an httpOnly cookie named `bear_session`. The value is the member id and the room id, signed with HMAC-SHA256 using `SESSION_SECRET`. When that variable is unset, the server uses `bear-swap-dev-session-secret`. That default is only for local development, and it is also written in `.env.example`. Set a long random value before you deploy. The cookie is `SameSite=Lax` and lasts 30 days. It is marked `Secure` when `NODE_ENV` is `production`. Joining again replaces the cookie with a new member, which does not own listings from the previous session. Opening `/rooms/[code]` keeps a session that already belongs to that room.

The listing and swap routes expect that cookie. No cookie is a 401. A cookie that does not verify, or names a member who is gone, is a 401. A cookie for a different room is a 403. A malformed join code is a 400. A code that matches the shape but not a room is a 404.

`have` has to be one section in the room. `wants` has to be a non-empty list of room sections, with no duplicates, and it cannot include `have`. `contact` is required. Only the member who posted a listing can edit or withdraw it. Withdrawing twice is a 400. An unknown listing id is a 404. A bad body or a listing id that is not a number is a 400.

`POST /api/rooms/:code/match` takes no body. It skips listings that already sit in a proposed or committed swap. The response is `{ "swaps" }`, every swap in the room, including declined and committed ones. Each one has `id`, `status` (`"proposed"`, `"committed"`, or `"declined"`), and `members` in cycle order. A member has `listingId`, `displayName`, `have`, `decision` (`"pending"`, `"confirmed"`, or `"declined"`), and `yours` (true when the signed-in member posted that listing). After a commit, members of that cycle also receive `contact`. In that order, each person would take the next member's section, and the last would take the first. Calling match again does not insert a second copy of a held listing.

`GET /api/rooms/:code/swaps` returns that same list and does not run the matcher.

Only someone who posted a listing in a swap can confirm or decline it. Another member of the room gets a 403. A bad swap id is a 400. An unknown id is a 404. The swap stays `proposed` until every listing in the cycle has confirmed. Confirming a committed swap returns it and does not write another commit. Declining a swap you already confirmed is a 400. So is declining one that is already committed, or confirming one that was declined.

## Quickstart

No accounts and no API keys. From a clone:

```bash
npm ci
npm run seed
npm run dev
```

Without `DATABASE_URL`, local development stores data in `data/pglite`. `npm run seed` writes two made-up CS 61B discussion rosters. None of the names are real students. Run it again and those two rooms are replaced. Rooms you created yourself stay put.

| Join code | Room | What it contains |
| --- | --- | --- |
| `CEDAR2` | CS 61B discussions (Cedar) | Sections 101–105, six listings |
| `ASPEN4` | CS 61B discussions (Aspen) | Sections 201–204, five listings |

Open http://localhost:3000 and join `CEDAR2`, open `/rooms/CEDAR2`, or use the Cedar demo button. The room page shows the join code, a copy-link button, a form for your listing, the open listings, and any swaps. Find swaps calls the match route. A mutual trade is shown as `A <-> B`. A rotation is shown as `A -> B -> C -> A`. Seed listings have no owner, so those cards stay pending: confirm and decline show up only on a listing you posted from this browser.

`SESSION_SECRET` is optional on your laptop. Leave it unset and the dev default from `.env.example` is used. Set `DATABASE_URL` if you want local development to talk to Neon instead of PGlite.

## Tests

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs the Vitest suite once and exits. It does not need a network or a Postgres server. The suite covers the matcher, rooms, the seed, sessions, listings, proposals, confirm or decline, contact privacy, room links, and the append-only audit log. CI uses Node.js 22 and runs lint, typecheck, tests, and the production build on every push and pull request. The production build succeeds even when `DATABASE_URL` is unset, because the database connection is opened on the first request.

## Deploy on Vercel

1. Create a Neon Postgres database and copy its connection string.
2. Import this repository into Vercel.
3. Set `DATABASE_URL` to the Neon connection string.
4. Set `SESSION_SECRET` to a long random value, for example the output of `openssl rand -hex 32`.
5. Deploy.

The first request after deploy creates the schema. You do not need to run a migration by hand. After that, create a room in the browser or open the Cedar demo.

## v0.2

This is v0.2. It keeps the v0.1 matching, confirm, decline, and audit-log behavior, stores rooms in PostgreSQL, and adds contact handoff after a commit, shareable room links, and a demo room. It does not enroll anyone, and it does not talk to campus systems.

## License

MIT. Copyright Advait Sharma. See [LICENSE](LICENSE).
