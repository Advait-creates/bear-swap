// @vitest-environment node

import { expect, test } from "vitest";
import { openDatabase } from "./db";
import { createRoom, joinRoom } from "./rooms";
import { rosters, seedDatabase } from "./seed";

test("seed loads both fictional CS 61B rosters", async () => {
  const db = await openDatabase();
  const summary = await seedDatabase(db);

  expect(summary).toEqual({ rooms: 2, sections: 9, listings: 11 });

  for (const roster of rosters) {
    const joined = await joinRoom(db, roster.joinCode.toLowerCase());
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
      expect(stored?.contact).toBeUndefined();
    }
  }

  await db.close();
});

test("seeding again replaces those rooms and leaves other rooms alone", async () => {
  const db = await openDatabase();
  await seedDatabase(db);

  const extra = await createRoom(db, { name: "Office hours swap", sections: ["OH A"] }, () => "FERN27");
  expect(extra.ok).toBe(true);
  if (!extra.ok) return;

  await seedDatabase(db);

  const cedar = await joinRoom(db, "CEDAR2");
  expect(cedar.ok && cedar.room.listings).toHaveLength(rosters[0].listings.length);

  const stillThere = await joinRoom(db, "FERN27");
  expect(stillThere.ok && stillThere.room.name).toBe("Office hours swap");

  const roomCount = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM rooms");
  expect(roomCount?.n).toBe(3);

  const listingCount = await db.one<{ n: number }>("SELECT COUNT(*)::int AS n FROM listings");
  expect(listingCount?.n).toBe(11);

  await db.close();
});

test("an unknown code is still rejected after the seed is loaded", async () => {
  const db = await openDatabase();
  await seedDatabase(db);
  expect((await joinRoom(db, "ZZZZZ2")).ok).toBe(false);
  expect((await joinRoom(db, "not-a-code")).ok).toBe(false);
  await db.close();
});
