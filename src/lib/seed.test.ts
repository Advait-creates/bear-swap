// @vitest-environment node

import { expect, test } from "vitest";
import { openDatabase } from "./db";
import { createRoom, joinRoom } from "./rooms";
import { rosters, seedDatabase } from "./seed";

test("seed loads both fictional CS 61B rosters", () => {
  const db = openDatabase(":memory:");
  const summary = seedDatabase(db);

  expect(summary).toEqual({ rooms: 2, sections: 9, listings: 11 });

  for (const roster of rosters) {
    const joined = joinRoom(db, roster.joinCode.toLowerCase());
    expect(joined.ok, roster.joinCode).toBe(true);
    if (!joined.ok) continue;

    expect(joined.room.name).toBe(roster.name);
    expect(joined.room.sections.map((section) => section.label)).toEqual(roster.sections);
    expect(joined.room.listings).toHaveLength(roster.listings.length);

    for (const listing of roster.listings) {
      const stored = joined.room.listings.find((row) => row.displayName === listing.displayName);
      expect(stored?.have).toBe(listing.have);
      expect(stored?.wants).toEqual(listing.wants);
      expect(stored?.wants).not.toContain(listing.have);
    }
  }

  db.close();
});

test("seeding again replaces those rooms and leaves other rooms alone", () => {
  const db = openDatabase(":memory:");
  seedDatabase(db);

  const extra = createRoom(db, { name: "Office hours swap", sections: ["OH A"] }, () => "FERN27");
  expect(extra.ok).toBe(true);
  if (!extra.ok) return;

  seedDatabase(db);

  const cedar = joinRoom(db, "CEDAR2");
  expect(cedar.ok && cedar.room.listings).toHaveLength(rosters[0].listings.length);

  const stillThere = joinRoom(db, "FERN27");
  expect(stillThere.ok && stillThere.room.name).toBe("Office hours swap");

  const roomCount = db.prepare("SELECT COUNT(*) AS n FROM rooms").get() as { n: number };
  expect(roomCount.n).toBe(3);

  const listingCount = db.prepare("SELECT COUNT(*) AS n FROM listings").get() as { n: number };
  expect(listingCount.n).toBe(11);

  db.close();
});

test("an unknown code is still rejected after the seed is loaded", () => {
  const db = openDatabase(":memory:");
  seedDatabase(db);
  expect(joinRoom(db, "ZZZZZ2").ok).toBe(false);
  expect(joinRoom(db, "not-a-code").ok).toBe(false);
  db.close();
});
