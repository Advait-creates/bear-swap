# bear-swap

Students post the discussion or lab section they have and the sections they would take. Each listing is an edge in a directed graph, from the section they have to a section they want. The matcher finds 2-cycles and 3-cycles, then keeps a disjoint set so the same listing is never used in two swaps.

Rooms, sections, and listings live in a local SQLite file. You can create a room, share a join code, and load two fictional CS 61B discussion rosters. The matcher that picks a disjoint set of cycles is not written yet.

## The problem

Section swaps usually live in a chat thread. Two people who want each other's time can sort that out. A three-person rotation is harder to see, and nothing stops two trades from both depending on the same seat. bear-swap is a room for one class where those listings sit together and the conflicts are computed.

The app does not talk to CalCentral or SIS, and it does not change enrollment. A proposed swap is still something the people in it have to act on.

## Cycle matching

A listing is a directed edge `have → want`.

- A **2-cycle** is a mutual swap: A wants B's section and B wants A's.
- A **3-cycle** is a rotation: A wants B, B wants C, and C wants A.
- Selection is **disjoint**. Once a listing is in a chosen cycle, it is not used again. Prefer the set that swaps more people, and break ties the same way every time, so the same graph always yields the same proposal.

Alice has discussion 101 and wants 102, Bob has 102 and wants 103, Cara has 103 and wants 101. That is one 3-cycle. All three move, and nobody is booked twice.

The matcher is planned as a pure function with fixture tests for a 2-cycle, a 3-cycle, a graph with no cycle, and two overlapping cycles where only one can be kept. That code is not in the tree yet.

## Data model

`better-sqlite3` opens `data/bear-swap.sqlite` (gitignored). Tests use an in-memory database, so `npm test` does not create that file and does not need a network.

- `rooms` has a display name and a unique join code. A code is 6 characters. The alphabet skips `0`, `1`, `I`, and `O`, so a code read off a screen is harder to mistype.
- `sections` belong to one room. The label is whatever the class calls that discussion or lab, for example `101 · Tue 9:00-10:00`.
- `members` records someone who created or joined a room. The session cookie names that member.
- `listings` are one person in a room: the section they have, and the sections they would take. Each wanted section is a row in `listing_wants`. A listing has to name at least one, and it cannot name the section they already have. Withdrawing one sets `withdrawn_at`. Open listings are the ones where that is still null. Listings loaded by the seed have no member, so the API will not edit them.

`POST /api/rooms` with `{ "name", "sections" }` creates a room and returns it, including the join code. `POST /api/rooms/join` with `{ "code" }` returns the room, its sections, and its open listings. A malformed code is a 400. A code that matches the shape but not a room is a 404. The home page posts to the same handlers.

Creating or joining a room sets an httpOnly cookie named `bear_session`. The value is the member id and the room id, signed with HMAC-SHA256 using `SESSION_SECRET`. When that variable is unset, the server uses `bear-swap-dev-session-secret`. That default is only for local development, and it is also written in `.env.example`. Set a long random value before you deploy. The cookie is `SameSite=Lax` and lasts 30 days. It is marked `Secure` when `NODE_ENV` is `production`. Joining again replaces the cookie with a new member, which does not own listings from the previous session.

The listing routes expect that cookie. No cookie is a 401. A cookie that does not verify, or names a member who is gone, is a 401. A cookie for a different room is a 403.

`GET /api/rooms/:code/listings` returns `{ "listings" }`, the open ones only.

`POST /api/rooms/:code/listings` with `{ "displayName", "have", "wants" }` posts a listing for the signed-in member and returns it with status 201. `have` has to be one section in the room. `wants` has to be a non-empty list of room sections, with no duplicates, and it cannot include `have`.

`PATCH /api/rooms/:code/listings/:id` takes the same JSON and replaces the listing. Only the member who posted it can do this.

`POST /api/rooms/:code/listings/:id/withdraw` withdraws it. The same ownership rule applies. Withdrawing twice is a 400. An unknown room or listing id is a 404. A bad body, a bad join code, or a listing id that is not a number is a 400.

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

Open http://localhost:3000. `npm run seed` is optional if you only want to create a room yourself.

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs the Vitest suite once and exits. It does not need a network. CI uses Node.js 22 and runs lint, typecheck, tests, and the production build on every push and pull request.

The database file stays on the machine you ran the app on. The matcher will too. Nothing here calls a paid API.

## License

MIT. Copyright Advait Sharma. See [LICENSE](LICENSE).
