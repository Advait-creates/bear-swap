// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { openDatabase, type AppDatabase } from "./db";
import { authMessages, handleCreateListing, handleListListings, handleUpdateListing, handleWithdrawListing } from "./listing-handlers";
import { listingMessages } from "./listings";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import { roomMessages } from "./rooms";
import { SESSION_COOKIE, signSession, verifySession } from "./session";
import type { ListingRecord } from "./types";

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

async function twoMembers(db: AppDatabase): Promise<{ code: string; owner: string; other: string }> {
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", {
      name: "CS 61B discussions",
      sections: ["101", "102", "103"],
    }),
    db,
  );
  const room = (await created.json()) as { room: { joinCode: string } };
  const joined = await handleJoinRoom(
    post("http://localhost/api/rooms/join", { code: room.room.joinCode }),
    db,
  );
  return { code: room.room.joinCode, owner: cookiePair(created), other: cookiePair(joined) };
}

const maya = {
  displayName: "Maya Chen",
  contact: "maya@example.berkeley.edu",
  have: "101",
  wants: ["102", "103"],
};

test("posts, edits, lists, and withdraws a listing for the member who joined", async () => {
  const db = await freshDb();
  const { code, owner } = await twoMembers(db);
  const url = `http://localhost/api/rooms/${code}/listings`;

  const created = await handleCreateListing(post(url, maya, owner), db, code);
  expect(created.status).toBe(201);
  const posted = (await created.json()) as { listing: ListingRecord };
  expect(posted.listing.have).toBe("101");
  expect(posted.listing.wants).toEqual(["102", "103"]);
  expect(posted.listing.contact).toBe("maya@example.berkeley.edu");

  const edited = await handleUpdateListing(
    post(
      `${url}/${posted.listing.id}`,
      { displayName: "Maya C.", contact: "maya@example.berkeley.edu", have: "102", wants: ["101"] },
      owner,
    ),
    db,
    code,
    String(posted.listing.id),
  );
  expect(edited.status).toBe(200);
  expect(await edited.json()).toEqual({
    listing: {
      id: posted.listing.id,
      displayName: "Maya C.",
      have: "102",
      wants: ["101"],
      yours: true,
      contact: "maya@example.berkeley.edu",
    },
  });

  const listed = await handleListListings(
    new Request(url, { headers: { Cookie: owner } }),
    db,
    code,
  );
  expect(listed.status).toBe(200);
  expect(await listed.json()).toEqual({
    listings: [
      {
        id: posted.listing.id,
        displayName: "Maya C.",
        have: "102",
        wants: ["101"],
        yours: true,
        contact: "maya@example.berkeley.edu",
      },
    ],
  });

  const withdrawn = await handleWithdrawListing(
    new Request(`${url}/${posted.listing.id}/withdraw`, { method: "POST", headers: { Cookie: owner } }),
    db,
    code,
    String(posted.listing.id),
  );
  expect(withdrawn.status).toBe(200);
  expect(await withdrawn.json()).toEqual({ withdrawn: true, id: posted.listing.id });

  const after = await handleListListings(new Request(url, { headers: { Cookie: owner } }), db, code);
  expect(await after.json()).toEqual({ listings: [] });

  const again = await handleWithdrawListing(
    new Request(`${url}/${posted.listing.id}/withdraw`, { method: "POST", headers: { Cookie: owner } }),
    db,
    code,
    String(posted.listing.id),
  );
  expect(again.status).toBe(400);
  expect(await again.json()).toEqual({ error: listingMessages.alreadyWithdrawn });
});

test("rejects listings that fail validation", async () => {
  const db = await freshDb();
  const { code, owner } = await twoMembers(db);
  const cases: { body: unknown; error: string }[] = [
    { body: { displayName: "Maya", contact: "maya@example.berkeley.edu", have: "101", wants: [] }, error: listingMessages.wantsRequired },
    { body: { displayName: "Maya", contact: "maya@example.berkeley.edu", have: "101", wants: ["101"] }, error: listingMessages.wantIsHave },
    { body: { displayName: "Maya", contact: "maya@example.berkeley.edu", have: "101", wants: ["999"] }, error: listingMessages.wantNotInRoom },
    { body: { displayName: "Maya", contact: "maya@example.berkeley.edu", have: "999", wants: ["102"] }, error: listingMessages.haveNotInRoom },
    { body: { displayName: "Maya", contact: "maya@example.berkeley.edu", have: "101", wants: "102" }, error: authMessages.wantsNotList },
    { body: { contact: "maya@example.berkeley.edu", have: "101", wants: ["102"] }, error: listingMessages.nameRequired },
    { body: { displayName: "Maya", have: "101", wants: ["102"] }, error: listingMessages.contactRequired },
  ];

  for (const entry of cases) {
    const response = await handleCreateListing(
      post(`http://localhost/api/rooms/${code}/listings`, entry.body, owner),
      db,
      code,
    );
    expect(response.status, entry.error).toBe(400);
    expect(await response.json()).toEqual({ error: entry.error });
  }

  const junk = await handleCreateListing(
    new Request(`http://localhost/api/rooms/${code}/listings`, {
      method: "POST",
      headers: { Cookie: owner, "Content-Type": "application/json" },
      body: "{",
    }),
    db,
    code,
  );
  expect(junk.status).toBe(400);
});

test("listing routes require this room's session", async () => {
  const db = await freshDb();
  const { code, owner } = await twoMembers(db);
  const url = `http://localhost/api/rooms/${code}/listings`;

  const missing = await handleCreateListing(post(url, maya), db, code);
  expect(missing.status).toBe(401);
  expect(await missing.json()).toEqual({ error: authMessages.joinFirst });

  const listed = await handleListListings(new Request(url), db, code);
  expect(listed.status).toBe(401);

  const flipped = owner.slice(0, -1) + (owner.endsWith("a") ? "b" : "a");
  const tampered = await handleCreateListing(
    post(url, maya, flipped),
    db,
    code,
  );
  expect(tampered.status).toBe(401);
  expect(await tampered.json()).toEqual({ error: authMessages.badSession });

  const otherRoom = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61A", sections: ["1"] }),
    db,
  );
  const other = (await otherRoom.json()) as { room: { joinCode: string } };
  const cross = await handleListListings(
    new Request(`http://localhost/api/rooms/${other.room.joinCode}/listings`, {
      headers: { Cookie: owner },
    }),
    db,
    other.room.joinCode,
  );
  expect(cross.status).toBe(403);
  expect(await cross.json()).toEqual({ error: authMessages.wrongRoom });

  const ownerSession = verifySession(owner.slice(`${SESSION_COOKIE}=`.length));
  const forged = `${SESSION_COOKIE}=${signSession({
    memberId: 9999,
    roomId: ownerSession?.roomId ?? 0,
  })}`;
  const stale = await handleCreateListing(post(url, maya, forged), db, code);
  expect(stale.status).toBe(401);
  expect(await stale.json()).toEqual({ error: authMessages.badSession });
});

test("someone else in the room cannot edit or withdraw your listing", async () => {
  const db = await freshDb();
  const { code, owner, other } = await twoMembers(db);
  const url = `http://localhost/api/rooms/${code}/listings`;
  const created = await handleCreateListing(post(url, maya, owner), db, code);
  const posted = (await created.json()) as { listing: ListingRecord };

  const edited = await handleUpdateListing(
    post(`${url}/${posted.listing.id}`, { displayName: "Nope", contact: "nope@example.berkeley.edu", have: "103", wants: ["101"] }, other),
    db,
    code,
    String(posted.listing.id),
  );
  expect(edited.status).toBe(403);
  expect(await edited.json()).toEqual({ error: listingMessages.notOwner });

  const withdrawn = await handleWithdrawListing(
    new Request(`${url}/${posted.listing.id}/withdraw`, { method: "POST", headers: { Cookie: other } }),
    db,
    code,
    String(posted.listing.id),
  );
  expect(withdrawn.status).toBe(403);
  expect(await withdrawn.json()).toEqual({ error: listingMessages.notOwner });

  const stillThere = await handleListListings(new Request(url, { headers: { Cookie: other } }), db, code);
  const body = (await stillThere.json()) as { listings: ListingRecord[] };
  expect(body.listings.map((listing) => listing.id)).toEqual([posted.listing.id]);
  expect(body.listings[0]?.contact).toBeUndefined();
});

test("unknown rooms and listings are 404s, and a bad code or id is a 400", async () => {
  const db = await freshDb();
  const { code, owner } = await twoMembers(db);

  const badCode = await handleListListings(
    new Request("http://localhost/api/rooms/nope!/listings", { headers: { Cookie: owner } }),
    db,
    "nope!",
  );
  expect(badCode.status).toBe(400);
  expect(await badCode.json()).toEqual({ error: roomMessages.invalidCode });

  const missingRoom = await handleListListings(
    new Request("http://localhost/api/rooms/ZZZZZ2/listings", { headers: { Cookie: owner } }),
    db,
    "ZZZZZ2",
  );
  expect(missingRoom.status).toBe(404);
  expect(await missingRoom.json()).toEqual({ error: roomMessages.unknownCode });

  const missingListing = await handleUpdateListing(
    post(`http://localhost/api/rooms/${code}/listings/999`, maya, owner),
    db,
    code,
    "999",
  );
  expect(missingListing.status).toBe(404);
  expect(await missingListing.json()).toEqual({ error: listingMessages.notFound });

  const posted = await handleCreateListing(
    post(`http://localhost/api/rooms/${code}/listings`, maya, owner),
    db,
    code,
  );
  const listing = (await posted.json()) as { listing: ListingRecord };
  const otherRoom = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61A", sections: ["1"] }),
    db,
  );
  const other = (await otherRoom.json()) as { room: { joinCode: string } };
  const otherCookie = otherRoom.headers.get("set-cookie")?.split(";")[0] ?? "";
  const wrongRoomListing = await handleWithdrawListing(
    new Request(
      `http://localhost/api/rooms/${other.room.joinCode}/listings/${listing.listing.id}/withdraw`,
      { method: "POST", headers: { Cookie: otherCookie } },
    ),
    db,
    other.room.joinCode,
    String(listing.listing.id),
  );
  expect(wrongRoomListing.status).toBe(404);
  expect(await wrongRoomListing.json()).toEqual({ error: listingMessages.notFound });

  const badId = await handleWithdrawListing(
    new Request(`http://localhost/api/rooms/${code}/listings/abc/withdraw`, {
      method: "POST",
      headers: { Cookie: owner },
    }),
    db,
    code,
    "abc",
  );
  expect(badId.status).toBe(400);
  expect(await badId.json()).toEqual({ error: authMessages.badListingId });
});
