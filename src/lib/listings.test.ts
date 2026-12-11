// @vitest-environment node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, expect, test } from "vitest";
import { openDatabase, type SqliteDatabase } from "./db";
import { createListing, listingMessages, openListings, updateListing, withdrawListing } from "./listings";
import { createMember, createRoom, joinRoom } from "./rooms";
import { seedDatabase } from "./seed";

const open: SqliteDatabase[] = [];

function freshDb(): SqliteDatabase {
  const db = openDatabase(":memory:");
  open.push(db);
  return db;
}

function roomId(db: SqliteDatabase): number {
  const created = createRoom(db, { name: "CS 61B", sections: ["101", "102", "103"] }, () => "CEDAR2");
  if (!created.ok) throw new Error(created.error);
  return created.room.id;
}

afterEach(() => {
  for (const db of open) {
    if (db.open) db.close();
  }
  open.length = 0;
});

test("rejects a listing whose have or wants are not a real swap", () => {
  const db = freshDb();
  const id = roomId(db);
  const memberId = createMember(db, id);

  expect(createListing(db, id, memberId, { displayName: "  ", have: "101", wants: ["102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.nameRequired,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "   ", wants: ["102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.haveRequired,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "101", wants: [] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantsRequired,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "101", wants: ["102", "  "] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantsBlank,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "101", wants: ["102", "102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.duplicateWant,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "101", wants: ["101", "102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantIsHave,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "999", wants: ["102"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.haveNotInRoom,
  });
  expect(createListing(db, id, memberId, { displayName: "Maya", have: "101", wants: ["102", "999"] })).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.wantNotInRoom,
  });

  expect(openListings(db, id)).toEqual([]);
});

test("only the owner can edit or withdraw, and a withdrawn listing leaves the open list", () => {
  const db = freshDb();
  const id = roomId(db);
  const owner = createMember(db, id);
  const other = createMember(db, id);

  const posted = createListing(db, id, owner, {
    displayName: " Maya Chen ",
    have: " 101 ",
    wants: [" 102 ", "103"],
  });
  expect(posted.ok).toBe(true);
  if (!posted.ok) return;
  expect(posted.listing).toMatchObject({ displayName: "Maya Chen", have: "101", wants: ["102", "103"] });

  const editedByOther = updateListing(db, id, other, posted.listing.id, {
    displayName: "Maya Chen",
    have: "102",
    wants: ["103"],
  });
  expect(editedByOther).toEqual({ ok: false, status: 403, error: listingMessages.notOwner });

  const withdrawnByOther = withdrawListing(db, id, other, posted.listing.id);
  expect(withdrawnByOther).toEqual({ ok: false, status: 403, error: listingMessages.notOwner });

  const edited = updateListing(db, id, owner, posted.listing.id, {
    displayName: "Maya Chen",
    have: "102",
    wants: ["101"],
  });
  expect(edited.ok && edited.listing).toMatchObject({ have: "102", wants: ["101"] });

  expect(withdrawListing(db, id, owner, posted.listing.id)).toEqual({ ok: true, id: posted.listing.id });
  expect(openListings(db, id)).toEqual([]);

  const joined = joinRoom(db, "CEDAR2");
  expect(joined.ok).toBe(true);
  if (!joined.ok) return;
  expect(joined.room.listings).toEqual([]);

  expect(withdrawListing(db, id, owner, posted.listing.id)).toEqual({
    ok: false,
    status: 400,
    error: listingMessages.alreadyWithdrawn,
  });
  expect(updateListing(db, id, owner, posted.listing.id, {
    displayName: "Maya Chen",
    have: "101",
    wants: ["102"],
  })).toEqual({ ok: false, status: 400, error: listingMessages.alreadyWithdrawn });
  expect(withdrawListing(db, id, owner, 999)).toEqual({
    ok: false,
    status: 404,
    error: listingMessages.notFound,
  });
});

test("seed listings stay up, and a member who just joined cannot withdraw them", () => {
  const db = freshDb();
  seedDatabase(db);
  const joined = joinRoom(db, "CEDAR2");
  if (!joined.ok) throw new Error(joined.error);

  const memberId = createMember(db, joined.room.id);
  const listing = joined.room.listings[0];
  expect(withdrawListing(db, joined.room.id, memberId, listing.id)).toEqual({
    ok: false,
    status: 403,
    error: listingMessages.notOwner,
  });
  expect(openListings(db, joined.room.id)).toHaveLength(joined.room.listings.length);
});

test("a database created before listings had an owner still opens", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bear-swap-"));
  const file = path.join(dir, "old.sqlite");
  const raw = new Database(file);
  raw.exec(`
    CREATE TABLE listings (
      id INTEGER PRIMARY KEY,
      room_id INTEGER NOT NULL,
      display_name TEXT NOT NULL,
      have_section_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  raw.close();

  const db = openDatabase(file);
  try {
    const columns = db.prepare("PRAGMA table_info(listings)").all() as { name: string }[];
    const names = columns.map((column) => column.name);
    expect(names).toContain("member_id");
    expect(names).toContain("withdrawn_at");

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    expect(tables.map((table) => table.name)).toContain("swaps");
    expect(tables.map((table) => table.name)).toContain("swap_members");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
