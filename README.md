# bear-swap

bear-swap is a small web app for swapping discussion or lab sections inside one class. Someone posts the section they have and the sections they would take. The app looks for two people who want each other's time, and for three people who can rotate, then keeps a set of those trades that does not use the same listing twice.

Section swaps usually live in a chat thread. A two-person trade is easy to see there. A three-person rotation is not, and nothing stops two trades from both depending on the same seat. A room in bear-swap is one class: the listings sit together, and the conflicts are computed.

The app does not talk to CalCentral or SIS, and it does not change anyone's enrollment. A proposed swap stays pending until everyone in it confirms, or until someone declines. People still have to go swap the section themselves.

## Features

- Create a course room, or join one with a 6-character code.
- Post the section you have and the sections you would take. Edit or withdraw your own listing.
- Find a disjoint set of 2-cycles and 3-cycles.
- Confirm or decline a proposed swap. It commits when every person in the cycle confirms. A decline puts those listings back up for another match.
- An append-only `swap_events` log of proposals, confirms, declines, and commits.
- A signed session cookie. No accounts and no paid APIs.
- Two fictional CS 61B discussion rooms, loaded by `npm run seed`, for a demo.

## How matching works

Open listings are the nodes of a directed graph. There is an edge from A to B when B's section is one of A's wants.

- A **2-cycle** is a mutual swap: A wants B's section and B wants A's.
- A **3-cycle** is a rotation: A wants B, B wants C, and C wants A.
- Selection is **disjoint**. Once a listing is in a chosen cycle, it is not used again. The matcher prefers the set that swaps more people, and it breaks ties the same way every time, so the same graph always yields the same proposal.

Alice has discussion 101 and wants 102, Bob has 102 and wants 103, Cara has 103 and wants 101. That is one 3-cycle. All three move, and nobody is booked twice.

`src/lib/matcher.ts` lists every 2-cycle and 3-cycle, then keeps the disjoint set that moves the most people. Two trades of two beat one rotation of three. When those counts match, each cycle is written starting at its smallest listing id. The cycles are sorted, and the set that comes first is kept.

A listing that is already in a proposed or committed swap is skipped on the next match. Declining releases those listings. A committed listing stays in the table, but it leaves the open list.

## Architecture

The browser talks to Next.js route handlers. Those handlers read and write one SQLite file through `better-sqlite3`. The session cookie is an HMAC of the member id and the room id. Matching and confirming both run in that process, against that file.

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
  sqlite[(SQLite file)]

  home --> routes
  room --> routes
  routes --> cookie
  routes --> match
  routes --> decide
  match --> sqlite
  decide --> sqlite
  routes --> sqlite
```

`data/bear-swap.sqlite` holds rooms, sections, members, listings, swaps, decisions, and the `swap_events` audit log. Tests use an in-memory database, so `npm test` does not create that file.

- `rooms` has a display name and a unique join code. A code is 6 characters. The alphabet skips `0`, `1`, `I`, and `O`, so a code read off a screen is harder to mistype.
- `sections` belong to one room. The label is whatever the class calls that discussion or lab, for example `101 · Tue 9:00-10:00`.
- `members` records someone who created or joined a room. The session cookie names that member.
- `listings` are one person in a room: the section they have, and the sections they would take. Each wanted section is a row in `listing_wants`. A listing has to name at least one, and it cannot name the section they already have. Withdrawing one sets `withdrawn_at`. Listings loaded by the seed have no member, so the API will not edit them, and a swap made only of those rows cannot be confirmed.
- `swaps` starts as `proposed`. It becomes `committed` when every person in the cycle has confirmed, and `declined` if anyone declines. The row stays either way.
- `swap_members` is one listing in that trade, stored in cycle order. The first member is the listing with the smallest id.
- `swap_decisions` is one confirm or decline for a listing in a swap. Confirming twice does not insert a second row. After you confirm, you cannot decline that swap.
- `swap_events` is append-only. A row is written when a swap is proposed, when someone confirms, when someone declines, and when the swap commits. Triggers reject updates and deletes. Deleting a room leaves the log in place, because the log has no foreign keys.

The commit is an `UPDATE` that matches only a `proposed` row, inside an immediate transaction. The commit event is written only when that update changes a row, so two confirms that finish the cycle cannot commit it twice.

## API

| Method | Path | What it does |
| --- | --- | --- |
| `POST` | `/api/rooms` | Create a room from `{ "name", "sections" }` |
| `POST` | `/api/rooms/join` | Join with `{ "code" }` |
| `GET` | `/api/rooms/:code/listings` | Open listings |
| `POST` | `/api/rooms/:code/listings` | Post `{ "displayName", "have", "wants" }` |
| `PATCH` | `/api/rooms/:code/listings/:id` | Replace your listing |
| `POST` | `/api/rooms/:code/listings/:id/withdraw` | Withdraw your listing |
| `POST` | `/api/rooms/:code/match` | Propose a disjoint set of swaps |
| `GET` | `/api/rooms/:code/swaps` | List swaps, without running the matcher |
| `POST` | `/api/rooms/:code/swaps/:id/confirm` | Confirm your seat in a swap |
| `POST` | `/api/rooms/:code/swaps/:id/decline` | Decline a swap and release its listings |

Creating or joining a room sets an httpOnly cookie named `bear_session`. The value is the member id and the room id, signed with HMAC-SHA256 using `SESSION_SECRET`. When that variable is unset, the server uses `bear-swap-dev-session-secret`. That default is only for local development, and it is also written in `.env.example`. Set a long random value before you deploy. The cookie is `SameSite=Lax` and lasts 30 days. It is marked `Secure` when `NODE_ENV` is `production`. Joining again replaces the cookie with a new member, which does not own listings from the previous session.

The listing and swap routes expect that cookie. No cookie is a 401. A cookie that does not verify, or names a member who is gone, is a 401. A cookie for a different room is a 403. A malformed join code is a 400. A code that matches the shape but not a room is a 404.

`have` has to be one section in the room. `wants` has to be a non-empty list of room sections, with no duplicates, and it cannot include `have`. Only the member who posted a listing can edit or withdraw it. Withdrawing twice is a 400. An unknown listing id is a 404. A bad body or a listing id that is not a number is a 400.

`POST /api/rooms/:code/match` takes no body. It skips listings that already sit in a proposed or committed swap. The response is `{ "swaps" }`, every swap in the room, including declined and committed ones. Each one has `id`, `status` (`"proposed"`, `"committed"`, or `"declined"`), and `members` in cycle order. A member has `listingId`, `displayName`, `have`, `decision` (`"pending"`, `"confirmed"`, or `"declined"`), and `yours` (true when the signed-in member posted that listing). In that order, each person would take the next member's section, and the last would take the first. Calling match again does not insert a second copy of a held listing.

`GET /api/rooms/:code/swaps` returns that same list and does not run the matcher.

Only someone who posted a listing in a swap can confirm or decline it. Another member of the room gets a 403. A bad swap id is a 400. An unknown id is a 404. The swap stays `proposed` until every listing in the cycle has confirmed. Confirming a committed swap returns it and does not write another commit. Declining a swap you already confirmed is a 400. So is declining one that is already committed, or confirming one that was declined.

## Quickstart

No accounts and no API keys. From a clone:

```bash
npm ci
npm run seed
npm run dev
```

`npm run seed` is the demo script. It writes two made-up CS 61B discussion rosters into `data/bear-swap.sqlite`. None of the names are real students. Run it again and those two rooms are replaced. Rooms you created yourself stay put.

| Join code | Room | What it contains |
| --- | --- | --- |
| `CEDAR2` | CS 61B discussions (Cedar) | Sections 101–105, six listings |
| `ASPEN4` | CS 61B discussions (Aspen) | Sections 201–204, five listings |

Open http://localhost:3000 and join `CEDAR2` or `ASPEN4`. The room page shows the join code, a form for your listing, the open listings, and any swaps. Find swaps calls the match route. A mutual trade is shown as `A <-> B`. A rotation is shown as `A -> B -> C -> A`. Seed listings have no owner, so those cards stay pending: confirm and decline show up only on a listing you posted from this browser. `npm run seed` is optional if you only want to create a room yourself.

`SESSION_SECRET` is optional on your laptop. Leave it unset and the dev default from `.env.example` is used.

## Screenshots

These are from a local run after `npm run seed`.

The Cedar room, with the seeded listings and the form:

![Cedar room after joining CEDAR2, with the listing form and six open listings](docs/screenshots/seeded-room.png)

The listing form uses the room's section list:

![Listing form with the five Cedar discussion times](docs/screenshots/listing-form.png)

Find swaps on Cedar proposes one rotation and one mutual trade. Theo is left out, because using him would drop someone else:

![Pending rotation of Maya, Jonah, and Luis, and a mutual swap between Priya and Samira](docs/screenshots/swap-cards.png)

Seed listings cannot be confirmed, because no session owns them. This card is from a separate room where Alex and Jordan each posted a listing and both confirmed:

![Committed mutual swap between Alex Kim and Jordan Lee](docs/screenshots/committed-swap.png)

A short walkthrough of joining Cedar, finding swaps, and opening a committed trade is in [docs/screenshots/demo.gif](docs/screenshots/demo.gif).

## Tests

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs the Vitest suite once and exits. It does not need a network. The suite covers the matcher, rooms, the seed, sessions, listings, proposals, and confirm or decline, including a repeated commit, two connections confirming at once, and the append-only audit log. CI uses Node.js 22 and runs lint, typecheck, tests, and the production build on every push and pull request.

## Docker

The image is multi-stage. The build stage installs Python, make, and g++ so `better-sqlite3` can compile its native addon when the published prebuild does not match the image, then runs `npm run build`. The runtime stage keeps the standalone Next.js server and that addon. SQLite lives on a volume at `/app/data`, which is where the app writes `bear-swap.sqlite`.

`SESSION_SECRET` comes from the environment. Compose reads it from the shell or from a gitignored `.env` file, and falls back to the dev default so a laptop demo starts. Set a long random value before you deploy.

```bash
export SESSION_SECRET="$(openssl rand -hex 32)"
docker compose build
docker compose up
```

Open http://localhost:3000. The volume starts empty. The tables are created on the first request, and you can create a room in the browser. The Cedar and Aspen rosters come from `npm run seed` when you run the app with Node on the host. `docker compose down` keeps the volume. `docker compose down -v` deletes it.

## Deploy

Run one machine that can keep a file. The database is a single SQLite file, opened with a native addon, and matching writes it in a transaction. Two copies of the process must not share that file.

**Fly.io.** A small Machine with a volume is the fit. The volume is mounted at `/app/data`, and `SESSION_SECRET` is a secret rather than a value in the image.

```toml
app = "bear-swap"
primary_region = "sjc"

[build]

[http_service]
  internal_port = 3000
  force_https = true
  auto_stop_machines = "stop"
  auto_start_machines = true
  min_machines_running = 0

[[mounts]]
  source = "bear_swap_data"
  destination = "/app/data"
```

```bash
fly volumes create bear_swap_data --region sjc --size 1
fly secrets set SESSION_SECRET="$(openssl rand -hex 32)"
fly deploy
```

Keep a single machine. A Fly volume attaches to one machine, and SQLite does not like two processes on one file.

**Render.** Use a Docker web service and a persistent disk mounted at `/app/data`. Set `SESSION_SECRET` in the service environment, and keep the instance count at 1. The disk has to outlive a restart or the rooms disappear.

Check the current free allowance on whichever host you pick. The requirement is one long-lived VM and a disk, not a particular price.

**Vercel serverless is a poor fit.** A serverless function has no durable disk: the writable area is temporary and local to that invocation. The next request can land on a different instance, so a SQLite file written by one call is not there for the next call. There is also no single process to hold the database lock, and `better-sqlite3` is a native addon that the serverless bundle often fails to load. A room full of listings only works if every request sees the same file.

## v0.1

This is v0.1 (`0.1.0` in `package.json`). It covers one class per room, on one SQLite file, with 2-cycles and 3-cycles, confirm and decline, and the audit log. It does not enroll anyone, and it does not talk to campus systems. There is no GitHub release for this version.

## License

MIT. Copyright Advait Sharma. See [LICENSE](LICENSE).
