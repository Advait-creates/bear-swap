import { canonicalJoinCode, generateJoinCode } from "./codes";
import { isUniqueConstraint, type AppDatabase } from "./db";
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

export async function loadRoom(db: AppDatabase, roomId: number, memberId: number | null = null): Promise<RoomRecord> {
  const room = await db.one<{ id: number; name: string; join_code: string }>(
    "SELECT id, name, join_code FROM rooms WHERE id = $1",
    [roomId],
  );
  if (!room) {
    throw new Error(`Room ${roomId} is not in the database.`);
  }

  const sections = await db.query<SectionRow>("SELECT id, label FROM sections WHERE room_id = $1 ORDER BY id", [
    roomId,
  ]);

  return {
    id: room.id,
    name: room.name,
    joinCode: room.join_code,
    sections,
    listings: await openListings(db, roomId, memberId),
  };
}

export async function insertRoom(
  db: AppDatabase,
  name: string,
  joinCode: string,
  sections: string[],
): Promise<RoomRecord> {
  const code = canonicalJoinCode(joinCode);
  if (!code) {
    throw new Error(`Refusing to store join code ${JSON.stringify(joinCode)}.`);
  }

  return db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      "INSERT INTO rooms (name, join_code) VALUES ($1, $2) RETURNING id",
      [name, code],
    );
    if (!inserted) throw new Error("Room insert did not return an id.");
    for (const label of sections) {
      await tx.run("INSERT INTO sections (room_id, label) VALUES ($1, $2)", [inserted.id, label]);
    }
    return loadRoom(tx, inserted.id);
  });
}

export async function createRoom(
  db: AppDatabase,
  input: { name: string; sections: string[] },
  generate: () => string = generateJoinCode,
): Promise<CreateRoomResult> {
  const parsed = validateRoomInput(input.name, input.sections);
  if (!parsed.ok) return parsed;

  for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
    const code = generate();
    if (!canonicalJoinCode(code)) {
      throw new Error(`Join code generator returned ${JSON.stringify(code)}.`);
    }
    try {
      return { ok: true, room: await insertRoom(db, parsed.name, code, parsed.sections) };
    } catch (error) {
      if (!isUniqueConstraint(error)) throw error;
    }
  }

  return { ok: false, error: roomMessages.codeExhausted };
}

export async function createMember(db: AppDatabase, roomId: number): Promise<number> {
  const row = await db.one<{ id: number }>("INSERT INTO members (room_id) VALUES ($1) RETURNING id", [roomId]);
  if (!row) throw new Error("Member insert did not return an id.");
  return row.id;
}

export async function findMember(
  db: AppDatabase,
  memberId: number,
): Promise<{ id: number; roomId: number } | null> {
  const row = await db.one<{ id: number; room_id: number }>("SELECT id, room_id FROM members WHERE id = $1", [
    memberId,
  ]);
  if (!row) return null;
  return { id: row.id, roomId: row.room_id };
}

export async function joinRoom(db: AppDatabase, rawCode: string): Promise<JoinRoomResult> {
  const code = canonicalJoinCode(rawCode);
  if (!code) return { ok: false, error: roomMessages.invalidCode };

  const row = await db.one<{ id: number }>("SELECT id FROM rooms WHERE join_code = $1", [code]);
  if (!row) return { ok: false, error: roomMessages.unknownCode };
  return { ok: true, room: await loadRoom(db, row.id) };
}

export async function addListing(db: AppDatabase, roomId: number, input: ListingInput): Promise<void> {
  const result = await createListing(db, roomId, null, input);
  if (!result.ok) throw new Error(result.error);
}

export async function deleteRoom(db: AppDatabase, roomId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.run(
      `DELETE FROM swap_decisions
       WHERE swap_id IN (SELECT id FROM swaps WHERE room_id = $1)`,
      [roomId],
    );
    await tx.run(
      `DELETE FROM swap_members
       WHERE swap_id IN (SELECT id FROM swaps WHERE room_id = $1)`,
      [roomId],
    );
    await tx.run("DELETE FROM swaps WHERE room_id = $1", [roomId]);
    await tx.run(
      `DELETE FROM listing_wants
       WHERE listing_id IN (SELECT id FROM listings WHERE room_id = $1)`,
      [roomId],
    );
    await tx.run("DELETE FROM listings WHERE room_id = $1", [roomId]);
    await tx.run("DELETE FROM members WHERE room_id = $1", [roomId]);
    await tx.run("DELETE FROM sections WHERE room_id = $1", [roomId]);
    await tx.run("DELETE FROM rooms WHERE id = $1", [roomId]);
  });
}
