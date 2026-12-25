// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { openDatabase, type AppDatabase } from "./db";
import { createListing } from "./listings";
import { authMessages, handleCreateListing, handleListListings } from "./listing-handlers";
import { handleMatch } from "./match-handlers";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import { createMember, createRoom, deleteRoom } from "./rooms";
import { handleConfirmSwap, handleDeclineSwap } from "./swap-handlers";
import { confirmSwap, proposeSwaps, roomSwaps, swapMessages } from "./swaps";
import type { ListingRecord, SwapRecord } from "./types";

const open: AppDatabase[] = [];

async function freshDb(): Promise<AppDatabase> {
  const db = await openDatabase();
  open.push(db);
  return db;
}

afterEach(async () => {
  for (const db of open) await db.close();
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
  db: AppDatabase,
  sections: string[],
): Promise<{ code: string; cookie: string }> {
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61B discussions", sections }),
    db,
  );
  const body = (await created.json()) as { room: { joinCode: string } };
  return { code: body.room.joinCode, cookie: cookiePair(created) };
}

async function join(db: AppDatabase, code: string): Promise<string> {
  const response = await handleJoinRoom(post("http://localhost/api/rooms/join", { code }), db);
  expect(response.status).toBe(200);
  return cookiePair(response);
}

async function postListing(
  db: AppDatabase,
  code: string,
  cookie: string,
  body: { displayName: string; have: string; wants: string[] },
): Promise<ListingRecord> {
  const response = await handleCreateListing(
    post(
      `http://localhost/api/rooms/${code}/listings`,
      { ...body, contact: `${body.displayName.toLowerCase().replace(" ", ".")}@example.berkeley.edu` },
      cookie,
    ),
    db,
    code,
  );
  expect(response.status).toBe(201);
  const posted = (await response.json()) as { listing: ListingRecord };
  return posted.listing;
}

async function match(db: AppDatabase, code: string, cookie: string): Promise<Response> {
  return handleMatch(
    new Request(`http://localhost/api/rooms/${code}/match`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    code,
  );
}

async function confirm(db: AppDatabase, code: string, cookie: string, swapId: number): Promise<Response> {
  return handleConfirmSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/confirm`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    code,
    String(swapId),
  );
}

async function decline(db: AppDatabase, code: string, cookie: string, swapId: number): Promise<Response> {
  return handleDeclineSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/decline`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    code,
    String(swapId),
  );
}

type EventRow = { kind: string; listing_id: number | null };

async function events(db: AppDatabase): Promise<EventRow[]> {
  return db.query<EventRow>("SELECT kind, listing_id FROM swap_events ORDER BY id");
}

async function kinds(db: AppDatabase): Promise<string[]> {
  return (await events(db)).map((event) => event.kind);
}

test("a swap commits once, when the last person confirms", async () => {
  const db = await freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102", "103"]);
  const luisCookie = await join(db, code);
  const priyaCookie = await join(db, code);

  const maya = await postListing(db, code, mayaCookie, {
    displayName: "Maya Chen",
    have: "101",
    wants: ["103"],
  });
  const luis = await postListing(db, code, luisCookie, {
    displayName: "Luis Ortega",
    have: "102",
    wants: ["101"],
  });
  const priya = await postListing(db, code, priyaCookie, {
    displayName: "Priya Shah",
    have: "103",
    wants: ["102"],
  });

  const matched = await match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");
  expect(await kinds(db)).toEqual(["propose"]);
  expect(proposed.swaps[0]?.members.every((member) => member.contact === undefined)).toBe(true);

  const first = await confirm(db, code, mayaCookie, swapId);
  expect(first.status).toBe(200);
  const afterMaya = (await first.json()) as { swap: SwapRecord };
  expect(afterMaya.swap.status).toBe("proposed");
  expect(afterMaya.swap.members.find((member) => member.listingId === maya.id)).toMatchObject({
    decision: "confirmed",
    yours: true,
  });
  expect(afterMaya.swap.members.find((member) => member.listingId === luis.id)?.decision).toBe("pending");
  expect(afterMaya.swap.members.find((member) => member.listingId === priya.id)?.decision).toBe("pending");
  expect(afterMaya.swap.members.every((member) => member.contact === undefined)).toBe(true);
  expect(await kinds(db)).toEqual(["propose", "confirm"]);

  const repeated = await confirm(db, code, mayaCookie, swapId);
  expect(repeated.status).toBe(200);
  expect(await kinds(db)).toEqual(["propose", "confirm"]);

  const cannotTakeItBack = await decline(db, code, mayaCookie, swapId);
  expect(cannotTakeItBack.status).toBe(400);
  expect(await cannotTakeItBack.json()).toEqual({ error: swapMessages.alreadyConfirmed });
  expect(await kinds(db)).toEqual(["propose", "confirm"]);

  const second = await confirm(db, code, priyaCookie, swapId);
  expect(second.status).toBe(200);
  expect(((await second.json()) as { swap: SwapRecord }).swap.status).toBe("proposed");
  expect(await kinds(db)).toEqual(["propose", "confirm", "confirm"]);

  const last = await confirm(db, code, luisCookie, swapId);
  expect(last.status).toBe(200);
  const committed = (await last.json()) as { swap: SwapRecord };
  expect(committed.swap.status).toBe("committed");
  expect(committed.swap.members.every((member) => member.decision === "confirmed")).toBe(true);
  expect(committed.swap.members.map((member) => member.contact).sort()).toEqual(
    [
      "luis.ortega@example.berkeley.edu",
      "maya.chen@example.berkeley.edu",
      "priya.shah@example.berkeley.edu",
    ].sort(),
  );
  expect(await kinds(db)).toEqual(["propose", "confirm", "confirm", "confirm", "commit"]);

  const lastAgain = await confirm(db, code, luisCookie, swapId);
  expect(lastAgain.status).toBe(200);
  expect(((await lastAgain.json()) as { swap: SwapRecord }).swap.status).toBe("committed");
  const mayaAgain = await confirm(db, code, mayaCookie, swapId);
  expect(mayaAgain.status).toBe(200);
  expect(await kinds(db)).toEqual(["propose", "confirm", "confirm", "confirm", "commit"]);

  const commits = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM swap_events WHERE kind = 'commit'");
  expect(commits?.n).toBe(1);
  const stored = await db.one<{ status: string }>("SELECT status FROM swaps WHERE id = $1", [swapId]);
  expect(stored?.status).toBe("committed");

  const room = await db.one<{ id: number }>("SELECT id FROM rooms");
  await expect(
    db.run(
      "INSERT INTO swap_events (room_id, swap_id, kind, member_id, listing_id) VALUES ($1, $2, 'commit', NULL, NULL)",
      [room?.id, swapId],
    ),
  ).rejects.toThrow(/unique|duplicate/i);

  const listed = await handleListListings(
    new Request(`http://localhost/api/rooms/${code}/listings`, { headers: { Cookie: mayaCookie } }),
    db,
    code,
  );
  expect(await listed.json()).toEqual({ listings: [] });
  const stillThere = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM listings WHERE withdrawn_at IS NULL");
  expect(stillThere?.n).toBe(3);
});

test("a committed swap hides contacts from someone outside the cycle", async () => {
  const db = await freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102"]);
  const luisCookie = await join(db, code);
  const outsiderCookie = await join(db, code);
  await postListing(db, code, mayaCookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, luisCookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });

  const matched = await match(db, code, mayaCookie);
  const swapId = ((await matched.json()) as { swaps: SwapRecord[] }).swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");
  expect((await confirm(db, code, mayaCookie, swapId)).status).toBe(200);
  expect((await confirm(db, code, luisCookie, swapId)).status).toBe(200);

  const outsider = await handleListSwapsSafe(db, code, outsiderCookie);
  expect(outsider[0]?.status).toBe("committed");
  expect(outsider[0]?.members.every((member) => member.contact === undefined)).toBe(true);

  const mayaView = await handleListSwapsSafe(db, code, mayaCookie);
  expect(mayaView[0]?.members.every((member) => typeof member.contact === "string")).toBe(true);
});

async function handleListSwapsSafe(db: AppDatabase, code: string, cookie: string): Promise<SwapRecord[]> {
  const { handleListSwaps } = await import("./match-handlers");
  const response = await handleListSwaps(
    new Request(`http://localhost/api/rooms/${code}/swaps`, { headers: { Cookie: cookie } }),
    db,
    code,
  );
  return ((await response.json()) as { swaps: SwapRecord[] }).swaps;
}

test("a decline releases the listings so they can be matched again", async () => {
  const db = await freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102"]);
  const luisCookie = await join(db, code);
  const maya = await postListing(db, code, mayaCookie, {
    displayName: "Maya Chen",
    have: "101",
    wants: ["102"],
  });
  const luis = await postListing(db, code, luisCookie, {
    displayName: "Luis Ortega",
    have: "102",
    wants: ["101"],
  });

  const matched = await match(db, code, mayaCookie);
  const first = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = first.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const declined = await decline(db, code, luisCookie, swapId);
  expect(declined.status).toBe(200);
  const body = (await declined.json()) as { swap: SwapRecord };
  expect(body.swap.status).toBe("declined");
  expect(body.swap.members.find((member) => member.listingId === luis.id)?.decision).toBe("declined");
  expect(body.swap.members.find((member) => member.listingId === maya.id)?.decision).toBe("pending");
  expect(await kinds(db)).toEqual(["propose", "decline"]);

  const again = await decline(db, code, luisCookie, swapId);
  expect(again.status).toBe(400);
  expect(await again.json()).toEqual({ error: swapMessages.alreadyDeclined });

  const tooLate = await confirm(db, code, mayaCookie, swapId);
  expect(tooLate.status).toBe(400);
  expect(await tooLate.json()).toEqual({ error: swapMessages.alreadyDeclined });
  expect(await kinds(db)).toEqual(["propose", "decline"]);

  const stillOpen = await handleListListings(
    new Request(`http://localhost/api/rooms/${code}/listings`, { headers: { Cookie: mayaCookie } }),
    db,
    code,
  );
  const openBody = (await stillOpen.json()) as { listings: ListingRecord[] };
  expect(openBody.listings.map((listing) => listing.id).sort()).toEqual([maya.id, luis.id].sort());

  const rematched = await match(db, code, mayaCookie);
  const next = (await rematched.json()) as { swaps: SwapRecord[] };
  expect(next.swaps).toHaveLength(2);
  expect(next.swaps[0]).toMatchObject({ id: swapId, status: "declined" });
  expect(next.swaps[1]?.status).toBe("proposed");
  expect(next.swaps[1]?.members.map((member) => member.listingId).sort()).toEqual([maya.id, luis.id].sort());
  expect(await kinds(db)).toEqual(["propose", "decline", "propose"]);

  const swapCount = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM swaps");
  expect(swapCount?.n).toBe(2);
});

test("listings in a pending or committed swap are not matched again", async () => {
  const db = await freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102", "201", "202"]);
  const luisCookie = await join(db, code);
  const maya = await postListing(db, code, mayaCookie, {
    displayName: "Maya Chen",
    have: "101",
    wants: ["102"],
  });
  const luis = await postListing(db, code, luisCookie, {
    displayName: "Luis Ortega",
    have: "102",
    wants: ["101"],
  });

  const matched = await match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const held = await match(db, code, luisCookie);
  const stillOne = (await held.json()) as { swaps: SwapRecord[] };
  expect(stillOne.swaps).toHaveLength(1);
  expect(await kinds(db)).toEqual(["propose"]);

  expect((await confirm(db, code, mayaCookie, swapId)).status).toBe(200);
  const during = await match(db, code, mayaCookie);
  const duringBody = (await during.json()) as { swaps: SwapRecord[] };
  expect(duringBody.swaps).toHaveLength(1);
  expect(duringBody.swaps[0]?.status).toBe("proposed");

  const jonahCookie = await join(db, code);
  const samiraCookie = await join(db, code);
  const jonah = await postListing(db, code, jonahCookie, {
    displayName: "Jonah Ellis",
    have: "201",
    wants: ["202"],
  });
  const samira = await postListing(db, code, samiraCookie, {
    displayName: "Samira Haddad",
    have: "202",
    wants: ["201"],
  });

  const added = await match(db, code, jonahCookie);
  const two = (await added.json()) as { swaps: SwapRecord[] };
  expect(two.swaps).toHaveLength(2);
  expect(two.swaps[1]?.members.map((member) => member.listingId).sort()).toEqual(
    [jonah.id, samira.id].sort(),
  );
  expect(two.swaps[1]?.members.some((member) => member.listingId === maya.id)).toBe(false);

  expect((await confirm(db, code, luisCookie, swapId)).status).toBe(200);
  const afterCommit = await match(db, code, mayaCookie);
  const afterBody = (await afterCommit.json()) as { swaps: SwapRecord[] };
  expect(afterBody.swaps).toHaveLength(2);
  expect(afterBody.swaps[0]?.status).toBe("committed");
  expect(await kinds(db)).toEqual(["propose", "confirm", "propose", "confirm", "commit"]);

  const listed = await handleListListings(
    new Request(`http://localhost/api/rooms/${code}/listings`, { headers: { Cookie: jonahCookie } }),
    db,
    code,
  );
  const openIds = ((await listed.json()) as { listings: ListingRecord[] }).listings.map(
    (listing) => listing.id,
  );
  expect(openIds).not.toContain(maya.id);
  expect(openIds).not.toContain(luis.id);
  expect(openIds.sort()).toEqual([jonah.id, samira.id].sort());

  const used = await db.query<{ status: string }>(
    `SELECT swaps.status AS status
     FROM swap_members
     JOIN swaps ON swaps.id = swap_members.swap_id
     WHERE swap_members.listing_id = $1`,
    [maya.id],
  );
  expect(used).toEqual([{ status: "committed" }]);
});

test("someone who is not in the swap cannot confirm or decline it", async () => {
  const db = await freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102"]);
  const luisCookie = await join(db, code);
  const outsiderCookie = await join(db, code);
  await postListing(db, code, mayaCookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, luisCookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });

  const matched = await match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const outsiderConfirm = await confirm(db, code, outsiderCookie, swapId);
  expect(outsiderConfirm.status).toBe(403);
  expect(await outsiderConfirm.json()).toEqual({ error: swapMessages.notMember });

  const outsiderDecline = await decline(db, code, outsiderCookie, swapId);
  expect(outsiderDecline.status).toBe(403);
  expect(await outsiderDecline.json()).toEqual({ error: swapMessages.notMember });

  const missing = await handleConfirmSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/confirm`, { method: "POST" }),
    db,
    code,
    String(swapId),
  );
  expect(missing.status).toBe(401);
  expect(await missing.json()).toEqual({ error: authMessages.joinFirst });

  const missingDecline = await handleDeclineSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/decline`, { method: "POST" }),
    db,
    code,
    String(swapId),
  );
  expect(missingDecline.status).toBe(401);

  const badId = await handleConfirmSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/nope/confirm`, {
      method: "POST",
      headers: { Cookie: mayaCookie },
    }),
    db,
    code,
    "nope",
  );
  expect(badId.status).toBe(400);
  expect(await badId.json()).toEqual({ error: swapMessages.badSwapId });

  const unknown = await confirm(db, code, mayaCookie, 9999);
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual({ error: swapMessages.notFound });

  expect(await kinds(db)).toEqual(["propose"]);
  const stored = await db.one<{ status: string }>("SELECT status FROM swaps WHERE id = $1", [swapId]);
  expect(stored?.status).toBe("proposed");

  expect((await confirm(db, code, mayaCookie, swapId)).status).toBe(200);
  expect(await kinds(db)).toEqual(["propose", "confirm"]);
});

test("two confirms at the same time do not commit the swap twice", async () => {
  const db = await freshDb();
  const created = await createRoom(
    db,
    { name: "CS 61B discussions", sections: ["101", "102"] },
    () => "RACE22",
  );
  if (!created.ok) throw new Error(created.error);
  const mayaId = await createMember(db, created.room.id);
  const luisId = await createMember(db, created.room.id);
  const maya = await createListing(db, created.room.id, mayaId, {
    displayName: "Maya Chen",
    contact: "maya.chen@example.berkeley.edu",
    have: "101",
    wants: ["102"],
  });
  const luis = await createListing(db, created.room.id, luisId, {
    displayName: "Luis Ortega",
    contact: "luis.ortega@example.berkeley.edu",
    have: "102",
    wants: ["101"],
  });
  if (!maya.ok || !luis.ok) throw new Error("expected both listings");
  await proposeSwaps(db, created.room.id, mayaId);
  const swapRow = await db.one<{ id: number }>("SELECT id FROM swaps");
  if (!swapRow) throw new Error("expected a swap");

  const results = await Promise.all([
    confirmSwap(db, created.room.id, mayaId, swapRow.id),
    confirmSwap(db, created.room.id, luisId, swapRow.id),
  ]);
  expect(results.every((result) => result.ok)).toBe(true);
  expect(await kinds(db)).toEqual(["propose", "confirm", "confirm", "commit"]);
  const stored = await db.one<{ status: string }>("SELECT status FROM swaps");
  expect(stored?.status).toBe("committed");
  const commits = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM swap_events WHERE kind = 'commit'");
  expect(commits?.n).toBe(1);

  const asMaya = await roomSwaps(db, created.room.id, mayaId);
  expect(asMaya[0]?.members.every((member) => member.contact)).toBe(true);
});

test("the swap audit log is append-only", async () => {
  const db = await freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  const other = await join(db, code);
  await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, other, { displayName: "Luis Ortega", have: "102", wants: ["101"] });
  expect((await match(db, code, cookie)).status).toBe(200);
  expect(await kinds(db)).toEqual(["propose"]);

  await expect(db.run("UPDATE swap_events SET kind = 'commit'")).rejects.toThrow(/append-only/);
  await expect(db.run("DELETE FROM swap_events")).rejects.toThrow(/append-only/);
  expect(await kinds(db)).toEqual(["propose"]);

  const room = await db.one<{ id: number }>("SELECT id FROM rooms");
  if (!room) throw new Error("expected a room");
  await deleteRoom(db, room.id);
  expect(await kinds(db)).toEqual(["propose"]);
  const swaps = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM swaps");
  expect(swaps?.n).toBe(0);
});
