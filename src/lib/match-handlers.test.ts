// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { openDatabase, type SqliteDatabase } from "./db";
import { authMessages, handleCreateListing, handleListListings, handleWithdrawListing } from "./listing-handlers";
import { handleListSwaps, handleMatch } from "./match-handlers";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import { deleteRoom, roomMessages } from "./rooms";
import { seedDatabase } from "./seed";
import { SESSION_COOKIE, signSession, verifySession } from "./session";
import type { ListingRecord, SwapRecord } from "./types";

const open: SqliteDatabase[] = [];

function freshDb(): SqliteDatabase {
  const db = openDatabase(":memory:");
  open.push(db);
  return db;
}

afterEach(() => {
  for (const db of open) {
    if (db.open) db.close();
  }
  open.length = 0;
});

function post(url: string, body: unknown, cookie?: string): Request {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("Cookie", cookie);
  return new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
}

function cookiePair(response: Response): string {
  const header = response.headers.get("set-cookie");
  if (!header) throw new Error("expected a session cookie");
  return header.split(";")[0] ?? "";
}

async function roomWith(
  db: SqliteDatabase,
  sections: string[],
): Promise<{ code: string; cookie: string }> {
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61B discussions", sections }),
    db,
  );
  const body = (await created.json()) as { room: { joinCode: string } };
  return { code: body.room.joinCode, cookie: cookiePair(created) };
}

async function postListing(
  db: SqliteDatabase,
  code: string,
  cookie: string,
  body: { displayName: string; have: string; wants: string[] },
): Promise<ListingRecord> {
  const response = await handleCreateListing(
    post(`http://localhost/api/rooms/${code}/listings`, body, cookie),
    db,
    code,
  );
  expect(response.status).toBe(201);
  const posted = (await response.json()) as { listing: ListingRecord };
  return posted.listing;
}

test("proposes a 3-way swap, leaves listings alone, and does not file it twice", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102", "103", "201", "202"]);
  const maya = await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["103"] });
  const luis = await postListing(db, code, cookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });
  const priya = await postListing(db, code, cookie, { displayName: "Priya Shah", have: "103", wants: ["102"] });

  const url = `http://localhost/api/rooms/${code}/match`;
  const before = await handleListListings(new Request(`http://localhost/api/rooms/${code}/listings`, {
    headers: { Cookie: cookie },
  }), db, code);

  const matched = handleMatch(new Request(url, { method: "POST", headers: { Cookie: cookie } }), db, code);
  expect(matched.status).toBe(200);
  const body = (await matched.json()) as { swaps: SwapRecord[] };
  expect(body.swaps).toEqual([
    {
      id: body.swaps[0]?.id,
      status: "proposed",
      members: [
        { listingId: maya.id, displayName: "Maya Chen", have: "101", decision: "pending", yours: true },
        { listingId: priya.id, displayName: "Priya Shah", have: "103", decision: "pending", yours: true },
        { listingId: luis.id, displayName: "Luis Ortega", have: "102", decision: "pending", yours: true },
      ],
    },
  ]);

  const after = await handleListListings(new Request(`http://localhost/api/rooms/${code}/listings`, {
    headers: { Cookie: cookie },
  }), db, code);
  expect(await after.json()).toEqual(await before.json());

  const again = handleMatch(new Request(url, { method: "POST", headers: { Cookie: cookie } }), db, code);
  expect(await again.json()).toEqual(body);
  const swapCount = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(swapCount.n).toBe(1);

  await postListing(db, code, cookie, { displayName: "Jonah Ellis", have: "201", wants: ["202"] });
  await postListing(db, code, cookie, { displayName: "Samira Haddad", have: "202", wants: ["201"] });
  const added = handleMatch(new Request(url, { method: "POST", headers: { Cookie: cookie } }), db, code);
  const next = (await added.json()) as { swaps: SwapRecord[] };
  expect(next.swaps).toHaveLength(2);
  expect(next.swaps[0]).toEqual(body.swaps[0]);
  expect(next.swaps[1]?.members.map((member) => member.have)).toEqual(["201", "202"]);

  const third = handleMatch(new Request(url, { method: "POST", headers: { Cookie: cookie } }), db, code);
  expect(await third.json()).toEqual(next);
  const swapsAfter = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(swapsAfter.n).toBe(2);

  const stillOpen = db.prepare("SELECT COUNT(*) AS n FROM listings WHERE withdrawn_at IS NULL").get() as {
    n: number;
  };
  expect(stillOpen.n).toBe(5);
});

test("a withdrawn listing is not put in a swap", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  const maya = await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, cookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });

  const withdrawn = await handleWithdrawListing(
    new Request(`http://localhost/api/rooms/${code}/listings/${maya.id}/withdraw`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    code,
    String(maya.id),
  );
  expect(withdrawn.status).toBe(200);

  const matched = handleMatch(
    new Request(`http://localhost/api/rooms/${code}/match`, { method: "POST", headers: { Cookie: cookie } }),
    db,
    code,
  );
  expect(matched.status).toBe(200);
  expect(await matched.json()).toEqual({ swaps: [] });
});

test("the match route requires this room's session", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  const url = `http://localhost/api/rooms/${code}/match`;

  const missing = handleMatch(new Request(url, { method: "POST" }), db, code);
  expect(missing.status).toBe(401);
  expect(await missing.json()).toEqual({ error: authMessages.joinFirst });

  const flipped = cookie.slice(0, -1) + (cookie.endsWith("a") ? "b" : "a");
  const tampered = handleMatch(new Request(url, { method: "POST", headers: { Cookie: flipped } }), db, code);
  expect(tampered.status).toBe(401);
  expect(await tampered.json()).toEqual({ error: authMessages.badSession });

  const otherRoom = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61A", sections: ["1"] }),
    db,
  );
  const other = (await otherRoom.json()) as { room: { joinCode: string } };
  const cross = handleMatch(
    new Request(`http://localhost/api/rooms/${other.room.joinCode}/match`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    other.room.joinCode,
  );
  expect(cross.status).toBe(403);
  expect(await cross.json()).toEqual({ error: authMessages.wrongRoom });

  const ownerSession = verifySession(cookie.slice(`${SESSION_COOKIE}=`.length));
  const forged = `${SESSION_COOKIE}=${signSession({
    memberId: 9999,
    roomId: ownerSession?.roomId ?? 0,
  })}`;
  const stale = handleMatch(new Request(url, { method: "POST", headers: { Cookie: forged } }), db, code);
  expect(stale.status).toBe(401);
  expect(await stale.json()).toEqual({ error: authMessages.badSession });

  const badCode = handleMatch(
    new Request("http://localhost/api/rooms/nope!/match", { method: "POST", headers: { Cookie: cookie } }),
    db,
    "nope!",
  );
  expect(badCode.status).toBe(400);
  expect(await badCode.json()).toEqual({ error: roomMessages.invalidCode });

  const missingRoom = handleMatch(
    new Request("http://localhost/api/rooms/ZZZZZ2/match", { method: "POST", headers: { Cookie: cookie } }),
    db,
    "ZZZZZ2",
  );
  expect(missingRoom.status).toBe(404);
  expect(await missingRoom.json()).toEqual({ error: roomMessages.unknownCode });
});

test("the seeded rooms propose the same swaps on a second run", async () => {
  const db = freshDb();
  seedDatabase(db);

  const cedarJoined = await handleJoinRoom(post("http://localhost/api/rooms/join", { code: "CEDAR2" }), db);
  const cedarCookie = cookiePair(cedarJoined);
  const cedar = handleMatch(
    new Request("http://localhost/api/rooms/CEDAR2/match", {
      method: "POST",
      headers: { Cookie: cedarCookie },
    }),
    db,
    "CEDAR2",
  );
  expect(cedar.status).toBe(200);
  const cedarBody = (await cedar.json()) as { swaps: SwapRecord[] };
  expect(cedarBody.swaps.map((swap) => swap.members.map((member) => member.displayName))).toEqual([
    ["Maya Chen", "Jonah Ellis", "Luis Ortega"],
    ["Priya Shah", "Samira Haddad"],
  ]);
  expect(cedarBody.swaps.every((swap) => swap.status === "proposed")).toBe(true);

  const cedarAgain = handleMatch(
    new Request("http://localhost/api/rooms/cedar2/match", {
      method: "POST",
      headers: { Cookie: cedarCookie },
    }),
    db,
    "cedar2",
  );
  expect(await cedarAgain.json()).toEqual(cedarBody);

  const aspenJoined = await handleJoinRoom(post("http://localhost/api/rooms/join", { code: "ASPEN4" }), db);
  const aspen = handleMatch(
    new Request("http://localhost/api/rooms/ASPEN4/match", {
      method: "POST",
      headers: { Cookie: cookiePair(aspenJoined) },
    }),
    db,
    "ASPEN4",
  );
  const aspenBody = (await aspen.json()) as { swaps: SwapRecord[] };
  expect(aspenBody.swaps.map((swap) => swap.members.map((member) => member.displayName))).toEqual([
    ["Avery Brooks", "Hana Ito", "Nico Alvarez"],
    ["Devon Blake", "Riley Okonkwo"],
  ]);

  const ids = [...cedarBody.swaps, ...aspenBody.swaps].flatMap((swap) =>
    swap.members.map((member) => member.listingId),
  );
  expect(new Set(ids).size).toBe(ids.length);

  const swapCount = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(swapCount.n).toBe(4);
});

test("GET swaps returns names and sections, and does not insert a swap", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102", "103"]);
  const url = `http://localhost/api/rooms/${code}/swaps`;

  const empty = handleListSwaps(new Request(url, { headers: { Cookie: cookie } }), db, code);
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual({ swaps: [] });
  const before = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(before.n).toBe(0);

  const maya = await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["103"] });
  const luis = await postListing(db, code, cookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });
  const priya = await postListing(db, code, cookie, { displayName: "Priya Shah", have: "103", wants: ["102"] });
  const matched = handleMatch(
    new Request(`http://localhost/api/rooms/${code}/match`, { method: "POST", headers: { Cookie: cookie } }),
    db,
    code,
  );
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };

  const listed = handleListSwaps(new Request(url, { headers: { Cookie: cookie } }), db, code);
  expect(listed.status).toBe(200);
  expect(await listed.json()).toEqual({
    swaps: [
      {
        id: proposed.swaps[0]?.id,
        status: "proposed",
        members: [
          { listingId: maya.id, displayName: "Maya Chen", have: "101", decision: "pending", yours: true },
          { listingId: priya.id, displayName: "Priya Shah", have: "103", decision: "pending", yours: true },
          { listingId: luis.id, displayName: "Luis Ortega", have: "102", decision: "pending", yours: true },
        ],
      },
    ],
  });

  const again = handleListSwaps(new Request(url, { headers: { Cookie: cookie } }), db, code);
  expect(await again.json()).toEqual(proposed);
  const after = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(after.n).toBe(1);
});

test("GET swaps requires this room's session", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  const url = `http://localhost/api/rooms/${code}/swaps`;

  const missing = handleListSwaps(new Request(url), db, code);
  expect(missing.status).toBe(401);
  expect(await missing.json()).toEqual({ error: authMessages.joinFirst });

  const flipped = cookie.slice(0, -1) + (cookie.endsWith("a") ? "b" : "a");
  const tampered = handleListSwaps(new Request(url, { headers: { Cookie: flipped } }), db, code);
  expect(tampered.status).toBe(401);
  expect(await tampered.json()).toEqual({ error: authMessages.badSession });

  const otherRoom = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61A", sections: ["1"] }),
    db,
  );
  const other = (await otherRoom.json()) as { room: { joinCode: string } };
  const cross = handleListSwaps(
    new Request(`http://localhost/api/rooms/${other.room.joinCode}/swaps`, { headers: { Cookie: cookie } }),
    db,
    other.room.joinCode,
  );
  expect(cross.status).toBe(403);
  expect(await cross.json()).toEqual({ error: authMessages.wrongRoom });

  const badCode = handleListSwaps(
    new Request("http://localhost/api/rooms/nope!/swaps", { headers: { Cookie: cookie } }),
    db,
    "nope!",
  );
  expect(badCode.status).toBe(400);
  expect(await badCode.json()).toEqual({ error: roomMessages.invalidCode });

  const missingRoom = handleListSwaps(
    new Request("http://localhost/api/rooms/ZZZZZ2/swaps", { headers: { Cookie: cookie } }),
    db,
    "ZZZZZ2",
  );
  expect(missingRoom.status).toBe(404);
  expect(await missingRoom.json()).toEqual({ error: roomMessages.unknownCode });
});

test("deleting a room removes the swaps that were proposed in it", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, cookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });
  const matched = handleMatch(
    new Request(`http://localhost/api/rooms/${code}/match`, { method: "POST", headers: { Cookie: cookie } }),
    db,
    code,
  );
  const body = (await matched.json()) as { swaps: SwapRecord[] };
  expect(body.swaps).toHaveLength(1);

  const joined = await handleJoinRoom(post("http://localhost/api/rooms/join", { code }), db);
  const room = (await joined.json()) as { room: { id: number } };
  deleteRoom(db, room.room.id);

  const swaps = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  const members = db.prepare("SELECT COUNT(*) AS n FROM swap_members").get() as { n: number };
  expect(swaps.n).toBe(0);
  expect(members.n).toBe(0);
});
