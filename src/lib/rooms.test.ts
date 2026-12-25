// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { canonicalJoinCode } from "./codes";
import { openDatabase, type AppDatabase } from "./db";
import { createRoom, joinRoom, roomMessages } from "./rooms";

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

test("two rooms never receive the same join code", async () => {
  const db = await freshDb();
  const codes = new Set<string>();

  for (let i = 0; i < 25; i++) {
    const result = await createRoom(db, { name: `Discussion ${i}`, sections: ["101"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(canonicalJoinCode(result.room.joinCode)).toBe(result.room.joinCode);
    expect(codes.has(result.room.joinCode)).toBe(false);
    codes.add(result.room.joinCode);
  }
});

test("a taken join code is skipped and the next one is stored", async () => {
  const db = await freshDb();
  const first = await createRoom(db, { name: "First", sections: ["101"] }, () => "CEDAR2");
  expect(first.ok && first.room.joinCode).toBe("CEDAR2");

  let calls = 0;
  const second = await createRoom(db, { name: "Second", sections: ["201"] }, () => {
    calls += 1;
    return calls === 1 ? "CEDAR2" : "ASPEN4";
  });

  expect(calls).toBe(2);
  expect(second.ok && second.room.joinCode).toBe("ASPEN4");

  const rows = await db.query<{ join_code: string }>("SELECT join_code FROM rooms ORDER BY id");
  expect(rows.map((row) => row.join_code)).toEqual(["CEDAR2", "ASPEN4"]);
});

test("gives up when every generated code is already taken", async () => {
  const db = await freshDb();
  await createRoom(db, { name: "First", sections: ["101"] }, () => "CEDAR2");
  const again = await createRoom(db, { name: "Second", sections: ["201"] }, () => "CEDAR2");
  expect(again).toEqual({ ok: false, error: roomMessages.codeExhausted });
});

test("rejects a room with no name or no sections", async () => {
  const db = await freshDb();
  expect(await createRoom(db, { name: "   ", sections: ["101"] })).toEqual({
    ok: false,
    error: roomMessages.nameRequired,
  });
  expect(await createRoom(db, { name: "CS 61B", sections: ["  ", ""] })).toEqual({
    ok: false,
    error: roomMessages.sectionsRequired,
  });
  expect(await createRoom(db, { name: "CS 61B", sections: ["101", "101"] })).toEqual({
    ok: false,
    error: roomMessages.duplicateSection,
  });
});

test("rejects join codes that are malformed", async () => {
  const db = await freshDb();
  const bad = ["", "   ", "ABC", "CEDAR22", "CED0R2", "CED1R2", "CEDIR2", "CEDOR2", "CE DAR", "nope!"];
  for (const code of bad) {
    expect(await joinRoom(db, code)).toEqual({ ok: false, error: roomMessages.invalidCode });
  }
});

test("rejects a well-formed code that no room uses", async () => {
  const db = await freshDb();
  expect(await joinRoom(db, "ZZZZZ2")).toEqual({ ok: false, error: roomMessages.unknownCode });
});

test("joins a room by code, ignoring case and surrounding spaces", async () => {
  const db = await freshDb();
  const created = await createRoom(
    db,
    { name: "CS 61B discussions", sections: ["101 · Tue 9:00-10:00", "102 · Tue 11:00-12:00"] },
    () => "CEDAR2",
  );
  expect(created.ok).toBe(true);
  if (!created.ok) return;

  const joined = await joinRoom(db, "  cedar2  ");
  expect(joined.ok).toBe(true);
  if (!joined.ok) return;
  expect(joined.room.id).toBe(created.room.id);
  expect(joined.room.name).toBe("CS 61B discussions");
  expect(joined.room.sections.map((section) => section.label)).toEqual([
    "101 · Tue 9:00-10:00",
    "102 · Tue 11:00-12:00",
  ]);
  expect(joined.room.listings).toEqual([]);
});
