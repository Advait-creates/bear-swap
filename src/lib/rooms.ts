import { canonicalJoinCode, generateJoinCode } from "./codes";
import type { SqliteDatabase } from "./db";
import type { ListingRecord, RoomRecord } from "./types";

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

export type ListingInput = {
  displayName: string;
  have: string;
  wants: string[];
};

type SectionRow = { id: number; label: string };
type ListingRow = { id: number; display_name: string; have_label: string };
type WantRow = { listing_id: number; label: string };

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

  const listings = db
    .prepare<[number], ListingRow>(
      `SELECT listings.id, listings.display_name, sections.label AS have_label
       FROM listings
       JOIN sections ON sections.id = listings.have_section_id
       WHERE listings.room_id = ?
       ORDER BY listings.id`,
    )
    .all(roomId);

  const wants = db
    .prepare<[number], WantRow>(
      `SELECT listing_wants.listing_id, sections.label AS label
       FROM listing_wants
       JOIN listings ON listings.id = listing_wants.listing_id
       JOIN sections ON sections.id = listing_wants.section_id
       WHERE listings.room_id = ?
       ORDER BY listing_wants.id`,
    )
    .all(roomId);

  const wantsByListing = new Map<number, string[]>();
  for (const want of wants) {
    const list = wantsByListing.get(want.listing_id);
    if (list) list.push(want.label);
    else wantsByListing.set(want.listing_id, [want.label]);
  }

  return {
    id: room.id,
    name: room.name,
    joinCode: room.join_code,
    sections,
    listings: listings.map(
      (listing): ListingRecord => ({
        id: listing.id,
        displayName: listing.display_name,
        have: listing.have_label,
        wants: wantsByListing.get(listing.id) ?? [],
      }),
    ),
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

export function joinRoom(db: SqliteDatabase, rawCode: string): JoinRoomResult {
  const code = canonicalJoinCode(rawCode);
  if (!code) return { ok: false, error: roomMessages.invalidCode };

  const row = db.prepare<[string], { id: number }>("SELECT id FROM rooms WHERE join_code = ?").get(code);
  if (!row) return { ok: false, error: roomMessages.unknownCode };
  return { ok: true, room: loadRoom(db, row.id) };
}

export function addListing(db: SqliteDatabase, roomId: number, input: ListingInput): void {
  const displayName = input.displayName.trim();
  if (!displayName || displayName.length > NAME_LIMIT) {
    throw new Error("A listing needs a display name of 1 to 80 characters.");
  }

  const have = input.have.trim();
  const wants = input.wants.map(cleanLabel);
  if (wants.length === 0 || wants.some((label) => label.length === 0)) {
    throw new Error("A listing needs at least one section to want.");
  }
  if (wants.includes(have)) {
    throw new Error(`${displayName} cannot want the section they already have.`);
  }
  if (new Set(wants).size !== wants.length) {
    throw new Error("A listing names the same wanted section twice.");
  }

  const haveRow = db
    .prepare<[number, string], { id: number }>("SELECT id FROM sections WHERE room_id = ? AND label = ?")
    .get(roomId, have);
  if (!haveRow) {
    throw new Error(`Section ${JSON.stringify(have)} is not in this room.`);
  }

  const wantIds: number[] = [];
  const findWant = db.prepare<[number, string], { id: number }>(
    "SELECT id FROM sections WHERE room_id = ? AND label = ?",
  );
  for (const label of wants) {
    const row = findWant.get(roomId, label);
    if (!row) throw new Error(`Section ${JSON.stringify(label)} is not in this room.`);
    wantIds.push(row.id);
  }

  const insert = db.transaction(() => {
    const info = db
      .prepare("INSERT INTO listings (room_id, display_name, have_section_id) VALUES (?, ?, ?)")
      .run(roomId, displayName, haveRow.id);
    const listingId = Number(info.lastInsertRowid);
    const insertWant = db.prepare("INSERT INTO listing_wants (listing_id, section_id) VALUES (?, ?)");
    for (const sectionId of wantIds) {
      insertWant.run(listingId, sectionId);
    }
  });
  insert();
}

export function deleteRoom(db: SqliteDatabase, roomId: number): void {
  const remove = db.transaction(() => {
    db.prepare(
      `DELETE FROM listing_wants
       WHERE listing_id IN (SELECT id FROM listings WHERE room_id = ?)`,
    ).run(roomId);
    db.prepare("DELETE FROM listings WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM sections WHERE room_id = ?").run(roomId);
    db.prepare("DELETE FROM rooms WHERE id = ?").run(roomId);
  });
  remove();
}
