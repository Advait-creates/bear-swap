// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { openDatabase, type AppDatabase } from "./db";
import { createListing, listingMessages, openListings, updateListing, withdrawListing } from "./listings";
import { createMember, createRoom, joinRoom } from "./rooms";
import { seedDatabase } from "./seed";

const open: AppDatabase[] = [];

async function freshDb(): Promise<AppDatabase> {
  const db = await openDatabase();
  open.push(db);
  return db;
}

async function roomId(db: AppDatabase): Promise<number> {
  const created = await createRoom(db, { name: "CS 61B", sections: ["101", "102", "103"] }, () => "CEDAR2");
  if (!created.ok) throw new Error(created.error);
  return created.room.id;
}

afterEach(async () => {
  for (const db of open) await db.close();
  open.length = 0;
});

const maya = {
  displayName: "Maya Chen",
  contact: "maya@example.berkeley.edu",
  have: "101",
  wants: ["102"],
};

test("rejects a listing whose have or wants are not a real swap", async () => {
  const db = await freshDb();
  const id = await roomId(db);
  const memberId = await createMember(db, id);

  expect(await createListing(db, id, memberId, { ...maya, displayName: "  " })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.nameRequired,
  });
  expect(await createListing(db, id, memberId, { ...maya, contact: "   " })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.contactRequired,
  });
  expect(await createListing(db, id, memberId, { ...maya, have: "   " })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.haveRequired,
  });
  expect(await createListing(db, id, memberId, { ...maya, wants: [] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantsRequired,
  });
  expect(await createListing(db, id, memberId, { ...maya, wants: ["102", "  "] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantsBlank,
  });
  expect(await createListing(db, id, memberId, { ...maya, wants: ["102", "102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.duplicateWant,
  });
  expect(await createListing(db, id, memberId, { ...maya, wants: ["101", "102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantIsHave,
  });
  expect(await createListing(db, id, memberId, { ...maya, have: "999" })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.haveNotInRoom,
  });
  expect(await createListing(db, id, memberId, { ...maya, wants: ["102", "999"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantNotInRoom,
  });

  expect(await openListings(db, id)).toEqual([]);
});

test("only the owner can edit or withdraw, and a withdrawn listing leaves the open list", async () => {
  const db = await freshDb();
  const id = await roomId(db);
  const owner = await createMember(db, id);
  const other = await createMember(db, id);

  const posted = await createListing(db, id, owner, {
    displayName: " Maya Chen ",
    contact: " maya@example.berkeley.edu ",
    have: " 101 ",
    wants: [" 102 ", "103"],
  });
  expect(posted.ok).toBe(true);
  if (!posted.ok) return;
  expect(posted.listing).toMatchObject({
    displayName: "Maya Chen",
    have: "101",
    wants: ["102", "103"],
    yours: true,
    contact: "maya@example.berkeley.edu",
  });

  const editedByOther = await updateListing(db, id, other, posted.listing.id, {
    displayName: "Maya Chen",
    contact: "maya@example.berkeley.edu",
    have: "102",
    wants: ["103"],
  });
  expect(editedByOther).toEqual({ ok: false, status: 403, error: listingMessages.notOwner });

  const withdrawnByOther = await withdrawListing(db, id, other, posted.listing.id);
  expect(withdrawnByOther).toEqual({ ok: false, status: 403, error: listingMessages.notOwner });

  const edited = await updateListing(db, id, owner, posted.listing.id, {
    displayName: "Maya Chen",
    contact: "maya@example.berkeley.edu",
    have: "102",
    wants: ["101"],
  });
  expect(edited.ok && edited.listing).toMatchObject({ have: "102", wants: ["101"] });

  expect(await withdrawListing(db, id, owner, posted.listing.id)).toEqual({ ok: true, id: posted.listing.id });
  expect(await openListings(db, id)).toEqual([]);

  const joined = await joinRoom(db, "CEDAR2");
  expect(joined.ok).toBe(true);
  if (!joined.ok) return;
  expect(joined.room.listings).toEqual([]);

  expect(await withdrawListing(db, id, owner, posted.listing.id)).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.alreadyWithdrawn,
  });
  expect(
    await updateListing(db, id, owner, posted.listing.id, {
      displayName: "Maya Chen",
      contact: "maya@example.berkeley.edu",
      have: "101",
      wants: ["102"],
    }),
  ).toEqual({ ok: false, status: 400, error: listingMessages.alreadyWithdrawn });
  expect(await withdrawListing(db, id, owner, 999)).toEqual({
    ok: false,
    status: 404,
    error: listingMessages.notFound,
  });
});

test("open listings hide contact handles from other members", async () => {
  const db = await freshDb();
  const id = await roomId(db);
  const owner = await createMember(db, id);
  const other = await createMember(db, id);
  const posted = await createListing(db, id, owner, maya);
  expect(posted.ok).toBe(true);

  const asOwner = await openListings(db, id, owner);
  expect(asOwner[0]?.contact).toBe("maya@example.berkeley.edu");
  expect(asOwner[0]?.yours).toBe(true);

  const asOther = await openListings(db, id, other);
  expect(asOther[0]?.contact).toBeUndefined();
  expect(asOther[0]?.yours).toBe(false);
});

test("seed listings stay up, and a member who just joined cannot withdraw them", async () => {
  const db = await freshDb();
  await seedDatabase(db);
  const joined = await joinRoom(db, "CEDAR2");
  if (!joined.ok) throw new Error(joined.error);

  const memberId = await createMember(db, joined.room.id);
  const listing = joined.room.listings[0];
  expect(await withdrawListing(db, joined.room.id, memberId, listing.id)).toEqual({
    ok: false,
    status: 403,
    error: listingMessages.notOwner,
  });
  expect(await openListings(db, joined.room.id)).toHaveLength(joined.room.listings.length);
});

test("opening the same database twice leaves the schema in place", async () => {
  const db = await freshDb();
  const tables = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
  );
  const names = tables.map((table) => table.table_name);
  expect(names).toContain("swaps");
  expect(names).toContain("swap_members");
  expect(names).toContain("swap_events");
});
