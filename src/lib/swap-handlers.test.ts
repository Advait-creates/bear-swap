// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, expect, test } from "vitest";
import { openDatabase, type SqliteDatabase } from "./db";
import { createListing } from "./listings";
import { authMessages, handleCreateListing, handleListListings } from "./listing-handlers";
import { handleMatch } from "./match-handlers";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import { createMember, createRoom, deleteRoom } from "./rooms";
import { handleConfirmSwap, handleDeclineSwap } from "./swap-handlers";
import { proposeSwaps, swapMessages } from "./swaps";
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

async function join(db: SqliteDatabase, code: string): Promise<string> {
  const response = await handleJoinRoom(post("http://localhost/api/rooms/join", { code }), db);
  expect(response.status).toBe(200);
  return cookiePair(response);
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

function match(db: SqliteDatabase, code: string, cookie: string): Response {
  return handleMatch(
    new Request(`http://localhost/api/rooms/${code}/match`, {
      method: "POST",
      headers: { Cookie: cookie },
    }),
    db,
    code,
  );
}

function confirm(db: SqliteDatabase, code: string, cookie: string, swapId: number): Response {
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

function decline(db: SqliteDatabase, code: string, cookie: string, swapId: number): Response {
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

function events(db: SqliteDatabase): EventRow[] {
  return db.prepare("SELECT kind, listing_id FROM swap_events ORDER BY id").all() as EventRow[];
}

function kinds(db: SqliteDatabase): string[] {
  return events(db).map((event) => event.kind);
}

test("a swap commits once, when the last person confirms", async () => {
  const db = freshDb();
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

  const matched = match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");
  expect(kinds(db)).toEqual(["propose"]);

  const first = confirm(db, code, mayaCookie, swapId);
  expect(first.status).toBe(200);
  const afterMaya = (await first.json()) as { swap: SwapRecord };
  expect(afterMaya.swap.status).toBe("proposed");
  expect(afterMaya.swap.members.find((member) => member.listingId === maya.id)).toMatchObject({
    decision: "confirmed",
    yours: true,
  });
  expect(afterMaya.swap.members.find((member) => member.listingId === luis.id)?.decision).toBe("pending");
  expect(afterMaya.swap.members.find((member) => member.listingId === priya.id)?.decision).toBe("pending");
  expect(kinds(db)).toEqual(["propose", "confirm"]);

  const repeated = confirm(db, code, mayaCookie, swapId);
  expect(repeated.status).toBe(200);
  expect(kinds(db)).toEqual(["propose", "confirm"]);

  const cannotTakeItBack = decline(db, code, mayaCookie, swapId);
  expect(cannotTakeItBack.status).toBe(400);
  expect(await cannotTakeItBack.json()).toEqual({ error: swapMessages.alreadyConfirmed });
  expect(kinds(db)).toEqual(["propose", "confirm"]);

  const second = confirm(db, code, priyaCookie, swapId);
  expect(second.status).toBe(200);
  expect(((await second.json()) as { swap: SwapRecord }).swap.status).toBe("proposed");
  expect(kinds(db)).toEqual(["propose", "confirm", "confirm"]);

  const last = confirm(db, code, luisCookie, swapId);
  expect(last.status).toBe(200);
  const committed = (await last.json()) as { swap: SwapRecord };
  expect(committed.swap.status).toBe("committed");
  expect(committed.swap.members.every((member) => member.decision === "confirmed")).toBe(true);
  expect(kinds(db)).toEqual(["propose", "confirm", "confirm", "confirm", "commit"]);

  const lastAgain = confirm(db, code, luisCookie, swapId);
  expect(lastAgain.status).toBe(200);
  expect(((await lastAgain.json()) as { swap: SwapRecord }).swap.status).toBe("committed");
  const mayaAgain = confirm(db, code, mayaCookie, swapId);
  expect(mayaAgain.status).toBe(200);
  expect(kinds(db)).toEqual(["propose", "confirm", "confirm", "confirm", "commit"]);

  const commits = db.prepare("SELECT COUNT(*) AS n FROM swap_events WHERE kind = 'commit'").get() as {
    n: number;
  };
  expect(commits.n).toBe(1);
  const stored = db.prepare("SELECT status FROM swaps WHERE id = ?").get(swapId) as { status: string };
  expect(stored.status).toBe("committed");

  const room = db.prepare("SELECT id FROM rooms").get() as { id: number };
  expect(() => {
    db.prepare(
      "INSERT INTO swap_events (room_id, swap_id, kind, member_id, listing_id) VALUES (?, ?, 'commit', NULL, NULL)",
    ).run(room.id, swapId);
  }).toThrow(/UNIQUE/);

  const listed = await handleListListings(
    new Request(`http://localhost/api/rooms/${code}/listings`, { headers: { Cookie: mayaCookie } }),
    db,
    code,
  );
  expect(await listed.json()).toEqual({ listings: [] });
  const stillThere = db.prepare("SELECT COUNT(*) AS n FROM listings WHERE withdrawn_at IS NULL").get() as {
    n: number;
  };
  expect(stillThere.n).toBe(3);
});

test("a decline releases the listings so they can be matched again", async () => {
  const db = freshDb();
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

  const matched = match(db, code, mayaCookie);
  const first = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = first.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const declined = decline(db, code, luisCookie, swapId);
  expect(declined.status).toBe(200);
  const body = (await declined.json()) as { swap: SwapRecord };
  expect(body.swap.status).toBe("declined");
  expect(body.swap.members.find((member) => member.listingId === luis.id)?.decision).toBe("declined");
  expect(body.swap.members.find((member) => member.listingId === maya.id)?.decision).toBe("pending");
  expect(kinds(db)).toEqual(["propose", "decline"]);

  const again = decline(db, code, luisCookie, swapId);
  expect(again.status).toBe(400);
  expect(await again.json()).toEqual({ error: swapMessages.alreadyDeclined });

  const tooLate = confirm(db, code, mayaCookie, swapId);
  expect(tooLate.status).toBe(400);
  expect(await tooLate.json()).toEqual({ error: swapMessages.alreadyDeclined });
  expect(kinds(db)).toEqual(["propose", "decline"]);

  const stillOpen = await handleListListings(
    new Request(`http://localhost/api/rooms/${code}/listings`, { headers: { Cookie: mayaCookie } }),
    db,
    code,
  );
  const openBody = (await stillOpen.json()) as { listings: ListingRecord[] };
  expect(openBody.listings.map((listing) => listing.id).sort()).toEqual([maya.id, luis.id].sort());

  const rematched = match(db, code, mayaCookie);
  const next = (await rematched.json()) as { swaps: SwapRecord[] };
  expect(next.swaps).toHaveLength(2);
  expect(next.swaps[0]).toMatchObject({ id: swapId, status: "declined" });
  expect(next.swaps[1]?.status).toBe("proposed");
  expect(next.swaps[1]?.members.map((member) => member.listingId).sort()).toEqual([maya.id, luis.id].sort());
  expect(kinds(db)).toEqual(["propose", "decline", "propose"]);

  const swapCount = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(swapCount.n).toBe(2);
});

test("listings in a pending or committed swap are not matched again", async () => {
  const db = freshDb();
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

  const matched = match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const held = match(db, code, luisCookie);
  const stillOne = (await held.json()) as { swaps: SwapRecord[] };
  expect(stillOne.swaps).toHaveLength(1);
  expect(kinds(db)).toEqual(["propose"]);

  expect(confirm(db, code, mayaCookie, swapId).status).toBe(200);
  const during = match(db, code, mayaCookie);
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

  const added = match(db, code, jonahCookie);
  const two = (await added.json()) as { swaps: SwapRecord[] };
  expect(two.swaps).toHaveLength(2);
  expect(two.swaps[1]?.members.map((member) => member.listingId).sort()).toEqual(
    [jonah.id, samira.id].sort(),
  );
  expect(two.swaps[1]?.members.some((member) => member.listingId === maya.id)).toBe(false);

  expect(confirm(db, code, luisCookie, swapId).status).toBe(200);
  const afterCommit = match(db, code, mayaCookie);
  const afterBody = (await afterCommit.json()) as { swaps: SwapRecord[] };
  expect(afterBody.swaps).toHaveLength(2);
  expect(afterBody.swaps[0]?.status).toBe("committed");
  expect(kinds(db)).toEqual(["propose", "confirm", "propose", "confirm", "commit"]);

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

  const used = db
    .prepare(
      `SELECT swaps.status AS status
       FROM swap_members
       JOIN swaps ON swaps.id = swap_members.swap_id
       WHERE swap_members.listing_id = ?`,
    )
    .all(maya.id) as { status: string }[];
  expect(used).toEqual([{ status: "committed" }]);
});

test("someone who is not in the swap cannot confirm or decline it", async () => {
  const db = freshDb();
  const { code, cookie: mayaCookie } = await roomWith(db, ["101", "102"]);
  const luisCookie = await join(db, code);
  const outsiderCookie = await join(db, code);
  await postListing(db, code, mayaCookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, luisCookie, { displayName: "Luis Ortega", have: "102", wants: ["101"] });

  const matched = match(db, code, mayaCookie);
  const proposed = (await matched.json()) as { swaps: SwapRecord[] };
  const swapId = proposed.swaps[0]?.id;
  if (!swapId) throw new Error("expected a swap");

  const outsiderConfirm = confirm(db, code, outsiderCookie, swapId);
  expect(outsiderConfirm.status).toBe(403);
  expect(await outsiderConfirm.json()).toEqual({ error: swapMessages.notMember });

  const outsiderDecline = decline(db, code, outsiderCookie, swapId);
  expect(outsiderDecline.status).toBe(403);
  expect(await outsiderDecline.json()).toEqual({ error: swapMessages.notMember });

  const missing = handleConfirmSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/confirm`, { method: "POST" }),
    db,
    code,
    String(swapId),
  );
  expect(missing.status).toBe(401);
  expect(await missing.json()).toEqual({ error: authMessages.joinFirst });

  const missingDecline = handleDeclineSwap(
    new Request(`http://localhost/api/rooms/${code}/swaps/${swapId}/decline`, { method: "POST" }),
    db,
    code,
    String(swapId),
  );
  expect(missingDecline.status).toBe(401);

  const badId = handleConfirmSwap(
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

  const unknown = confirm(db, code, mayaCookie, 9999);
  expect(unknown.status).toBe(404);
  expect(await unknown.json()).toEqual({ error: swapMessages.notFound });

  expect(kinds(db)).toEqual(["propose"]);
  const stored = db.prepare("SELECT status FROM swaps WHERE id = ?").get(swapId) as { status: string };
  expect(stored.status).toBe("proposed");

  expect(confirm(db, code, mayaCookie, swapId).status).toBe(200);
  expect(kinds(db)).toEqual(["propose", "confirm"]);
});

function confirmFromOtherConnection(
  file: string,
  roomId: number,
  memberId: number,
  swapId: number,
): Promise<{ ok: boolean; thrown?: string }> {
  const dbModule = JSON.stringify(path.join(process.cwd(), "src/lib/db.ts"));
  const swapsModule = JSON.stringify(path.join(process.cwd(), "src/lib/swaps.ts"));
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      `
        const { workerData, parentPort } = require("node:worker_threads");
        require("tsx/cjs");
        const { openDatabase } = require(${dbModule});
        const { confirmSwap } = require(${swapsModule});
        const db = openDatabase(workerData.file);
        try {
          const result = confirmSwap(
            db,
            workerData.roomId,
            workerData.memberId,
            workerData.swapId,
          );
          parentPort.postMessage({ ok: result.ok === true });
        } catch (error) {
          parentPort.postMessage({ ok: false, thrown: String(error) });
        } finally {
          db.close();
        }
      `,
      { eval: true, workerData: { file, roomId, memberId, swapId } },
    );
    worker.on("message", resolve);
    worker.on("error", reject);
  });
}

// Two connections confirm the same trade at once. The immediate transaction
// takes the write lock before reading, so one commit row is written.
test("two confirms at the same time do not commit the swap twice", async () => {
  const file = path.join(os.tmpdir(), `bear-swap-race-${process.pid}-${Date.now()}.sqlite`);
  const db = openDatabase(file);
  open.push(db);

  const created = createRoom(
    db,
    { name: "CS 61B discussions", sections: ["101", "102"] },
    () => "RACE22",
  );
  if (!created.ok) throw new Error(created.error);
  const mayaId = createMember(db, created.room.id);
  const luisId = createMember(db, created.room.id);
  const maya = createListing(db, created.room.id, mayaId, {
    displayName: "Maya Chen",
    have: "101",
    wants: ["102"],
  });
  const luis = createListing(db, created.room.id, luisId, {
    displayName: "Luis Ortega",
    have: "102",
    wants: ["101"],
  });
  if (!maya.ok || !luis.ok) throw new Error("expected both listings");
  proposeSwaps(db, created.room.id, mayaId);
  const swapRow = db.prepare("SELECT id FROM swaps").get() as { id: number };
  db.close();

  try {
    const results = await Promise.all([
      confirmFromOtherConnection(file, created.room.id, mayaId, swapRow.id),
      confirmFromOtherConnection(file, created.room.id, luisId, swapRow.id),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);

    const check = openDatabase(file);
    open.push(check);
    expect(kinds(check)).toEqual(["propose", "confirm", "confirm", "commit"]);
    const stored = check.prepare("SELECT status FROM swaps").get() as { status: string };
    expect(stored.status).toBe("committed");
    const commits = check.prepare("SELECT COUNT(*) AS n FROM swap_events WHERE kind = 'commit'").get() as {
      n: number;
    };
    expect(commits.n).toBe(1);
  } finally {
    for (const database of open) {
      if (database.open) database.close();
    }
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true });
  }
});

test("the swap audit log is append-only", async () => {
  const db = freshDb();
  const { code, cookie } = await roomWith(db, ["101", "102"]);
  const other = await join(db, code);
  await postListing(db, code, cookie, { displayName: "Maya Chen", have: "101", wants: ["102"] });
  await postListing(db, code, other, { displayName: "Luis Ortega", have: "102", wants: ["101"] });
  expect(match(db, code, cookie).status).toBe(200);
  expect(kinds(db)).toEqual(["propose"]);

  expect(() => db.prepare("UPDATE swap_events SET kind = 'commit'").run()).toThrow(/append-only/);
  expect(() => db.prepare("DELETE FROM swap_events").run()).toThrow(/append-only/);
  expect(kinds(db)).toEqual(["propose"]);

  const room = db.prepare("SELECT id FROM rooms").get() as { id: number };
  deleteRoom(db, room.id);
  expect(kinds(db)).toEqual(["propose"]);
  const swaps = db.prepare("SELECT COUNT(*) AS n FROM swaps").get() as { n: number };
  expect(swaps.n).toBe(0);
});
