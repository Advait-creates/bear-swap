// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { canonicalJoinCode } from "./codes";
import { openDatabase, type SqliteDatabase } from "./db";
import { createRoom, joinRoom, roomMessages } from "./rooms";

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

test("two rooms never receive the same join code", () => {
  const db = freshDb();
  const codes = new Set<string>();

  for (let i = 0; i < 25; i++) {
    const result = createRoom(db, { name: `Discussion ${i}`, sections: ["101"] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(canonicalJoinCode(result.room.joinCode)).toBe(result.room.joinCode);
    expect(codes.has(result.room.joinCode)).toBe(false);
    codes.add(result.room.joinCode);
  }
});

test("a taken join code is skipped and the next one is stored", () => {
  const db = freshDb();
  const first = createRoom(db, { name: "First", sections: ["101"] }, () => "CEDAR2");
  expect(first.ok && first.room.joinCode).toBe("CEDAR2");

  let calls = 0;
  const second = createRoom(db, { name: "Second", sections: ["201"] }, () => {
    calls += 1;
    return calls === 1 ? "CEDAR2" : "ASPEN4";
  });

  expect(calls).toBe(2);
  expect(second.ok && second.room.joinCode).toBe("ASPEN4");

  const rows = db.prepare("SELECT join_code FROM rooms ORDER BY id").all() as { join_code: string }[];
  expect(rows.map((row) => row.join_code)).toEqual(["CEDAR2", "ASPEN4"]);
});

test("gives up when every generated code is already taken", () => {
  const db = freshDb();
  createRoom(db, { name: "First", sections: ["101"] }, () => "CEDAR2");
  const again = createRoom(db, { name: "Second", sections: ["201"] }, () => "CEDAR2");
  expect(again).toEqual({ ok: false, error: roomMessages.codeExhausted });
});

test("rejects a room with no name or no sections", () => {
  const db = freshDb();
  expect(createRoom(db, { name: "   ", sections: ["101"] })).toEqual({
    ok: false,
    error: roomMessages.nameRequired,
  });
  expect(createRoom(db, { name: "CS 61B", sections: ["  ", ""] })).toEqual({
    ok: false,
    error: roomMessages.sectionsRequired,
  });
  expect(createRoom(db, { name: "CS 61B", sections: ["101", "101"] })).toEqual({
    ok: false,
    error: roomMessages.duplicateSection,
  });
});

test("rejects join codes that are malformed", () => {
  const db = freshDb();
  const bad = ["", "   ", "ABC", "CEDAR22", "CED0R2", "CED1R2", "CEDIR2", "CEDOR2", "CE DAR", "nope!"];
  for (const code of bad) {
    expect(joinRoom(db, code)).toEqual({ ok: false, error: roomMessages.invalidCode });
  }
});

test("rejects a well-formed code that no room uses", () => {
  const db = freshDb();
  expect(joinRoom(db, "ZZZZZ2")).toEqual({ ok: false, error: roomMessages.unknownCode });
});

test("joins a room by code, ignoring case and surrounding spaces", () => {
  const db = freshDb();
  const created = createRoom(
    db,
    { name: "CS 61B discussions", sections: ["101 · Tue 9:00-10:00", "102 · Tue 11:00-12:00"] },
    () => "CEDAR2",
  );
  expect(created.ok).toBe(true);
  if (!created.ok) return;

  const joined = joinRoom(db, "  cedar2  ");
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
