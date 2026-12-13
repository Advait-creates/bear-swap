import { canonicalJoinCode, generateJoinCode } from "./codes";
import type { SqliteDatabase } from "./db";
import { createListing, openListings } from "./listings";
import type { ListingInput, RoomRecord } from "./types";

const NAME_LIMIT = 80;
const SECTION_LIMIT = 80;
const SECTION_CAP = 40;
const CODE_ATTEMPTS = 8;

export const roomMessages = {
  nameRequired: "Enter a room name.",
  nameTooLong: "Room names can be at most 80 characters.",
  sectionsRequired: "Add at least one section.",
  tooManySections: "A room can have at most 40 sections.",
  sectionTooLong: "Section labels can be at most 80 characters.",
  duplicateSection: "Those section labels repeat. Each one in a room has to be different.",
  invalidCode: "That code doesn't look right. A join code is 6 letters or numbers, with no 0, 1, I, or O.",
  unknownCode: "No room uses that code.",
  codeExhausted: "Could not come up with a free join code. Try again.",
};

type Failure = { ok: false; error: string };
type CreateSuccess = { ok: true; room: RoomRecord };
type JoinSuccess = { ok: true; room: RoomRecord };

export type CreateRoomResult = CreateSuccess | Failure;
export type JoinRoomResult = JoinSuccess | Failure;

type SectionRow = { id: number; label: string };

function cleanLabel(value: string): string {
  return value.trim();
}

function validateRoomInput(
  name: string,
  sections: string[],
): { ok: true; name: string; sections: string[] } | Failure {
  const trimmedName = name.trim();
  if (!trimmedName) return { ok: false, error: roomMessages.nameRequired };
  if (trimmedName.length > NAME_LIMIT) return { ok: false, error: roomMessages.nameTooLong };

  const labels = sections.map(cleanLabel).filter((label) => label.length > 0);
  if (labels.length === 0) return { ok: false, error: roomMessages.sectionsRequired };
  if (labels.length > SECTION_CAP) return { ok: false, error: roomMessages.tooManySections };
  if (labels.some((label) => label.length > SECTION_LIMIT)) {
    return { ok: false, error: roomMessages.sectionTooLong };
  }
  if (new Set(labels).size !== labels.length) {
    return { ok: false, error: roomMessages.duplicateSection };
  }
  return { ok: true, name: trimmedName, sections: labels };
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}

export function loadRoom(db: SqliteDatabase, roomId: number): RoomRecord {
  const room = db
    .prepare<[number], { id: number; name: string; join_code: string }>(
      "SELECT id, name, join_code FROM rooms WHERE id = ?",
    )
    .get(roomId);
  if (!room) {
    throw new Error(`Room ${roomId} is not in the database.`);
  }

  const sections = db
    .prepare<[number], SectionRow>("SELECT id, label FROM sections WHERE room_id = ? ORDER BY id")
    .all(roomId);

  return {
    id: room.id,
    name: room.name,
    joinCode: room.join_code,
    sections,
    listings: openListings(db, roomId),
  };
}

export function insertRoom(
  db: SqliteDatabase,
  name: string,
  joinCode: string,
  sections: string[],
): RoomRecord {
  const code = canonicalJoinCode(joinCode);
  if (!code) {
    throw new Error(`Refusing to store join code ${JSON.stringify(joinCode)}.`);
  }

  const insert = db.transaction(() => {
    const info = db.prepare("INSERT INTO rooms (name, join_code) VALUES (?, ?)").run(name, code);
    const roomId = Number(info.lastInsertRowid);
    const insertSection = db.prepare("INSERT INTO sections (room_id, label) VALUES (?, ?)");
    for (const label of sections) {
      insertSection.run(roomId, label);
    }
    return loadRoom(db, roomId);
  });

  return insert();
}

export function createRoom(
  db: SqliteDatabase,
  input: { name: string; sections: string[] },
  generate: () => string = generateJoinCode,
): CreateRoomResult {
  const parsed = validateRoomInput(input.name, input.sections);
  if (!parsed.ok) return parsed;

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = generate();
    if (!canonicalJoinCode(code)) {
      throw new Error(`Join code generator returned ${JSON.stringify(code)}.`);
    }
    try {
      return { ok: true, room: insertRoom(db, parsed.name, code, parsed.sections) };
    } catch (error) {
      if (!isUniqueConstraint(error)) throw error;
    }
  }

  return { ok: false, error: roomMessages.codeExhausted };
}

export function createMember(db: SqliteDatabase, roomId: number): number {
  const info = db.prepare("INSERT INTO members (room_id) VALUES (?)").run(roomId);
  return Number(info.lastInsertRowid);
}

export function findMember(
  db: SqliteDatabase,
  memberId: number,
): { id: number; roomId: number } | null {
  const row = db
    .prepare<[number], { id: number; room_id: number }>("SELECT id, room_id FROM members WHERE id = ?")
    .get(memberId);
  if (!row) return null;
  return { id: row.id, roomId: row.room_id };
}

export function joinRoom(db: SqliteDatabase, rawCode: string): JoinRoomResult {
  const code = canonicalJoinCode(rawCode);
  if (!code) return { ok: false, error: roomMessages.invalidCode };

  const row = db.prepare<[string], { id: number }>("SELECT id FROM rooms WHERE join_code = ?").get(code);
  if (!row) return { ok: false, error: roomMessages.unknownCode };
  return { ok: true, room: loadRoom(db, row.id) };
}

export function addListing(db: SqliteDatabase, roomId: number, input: ListingInput): void {
  const result = createListing(db, roomId, null, input);
  if (!result.ok) throw new Error(result.error);
}

export function deleteRoom(db: SqliteDatabase, roomId: number): void {
  const remove = db.transaction(() => {
    db.prepare(
      `DELETE FROM swap_decisions
       WHERE swap_id IN (SELECT id FROM swaps WHERE room_id = ?)`,
    ).run(roomId);
    db.prepare(
      `DELETE FROM swap_members
       WHERE swap_id IN (SELECT id FROM swaps WHERE room_id = ?)`,
    ).run(roomId);
    db.prepare("DELETE FROM swaps WHERE room_id = ?").run(roomId);
    db.prepare(
      `DELETE FROM listing_wants
       WHERE listing_id IN (SELECT id FROM listings WHERE room_id = ?)`,
    ).run(roomId);
    db.prepare("DELETE FROM listings WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM members WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM sections WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
  });
  remove();
}
