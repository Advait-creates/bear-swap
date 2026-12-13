import type { SqliteDatabase } from "./db";
import type { ListingInput, ListingRecord } from "./types";

const NAME_LIMIT = 80;

export const listingMessages = {
  nameRequired: "Enter the name to show on your listing.",
  nameTooLong: "That name is too long. Keep it to 80 characters.",
  haveRequired: "Say which section you have.",
  wantsRequired: "Name at least one section you would take.",
  wantsBlank: "A section you want was blank.",
  duplicateWant: "You listed the same section twice.",
  wantIsHave: "You already have that section, so it can't be one you want.",
  haveNotInRoom: "The section you have isn't in this room.",
  wantNotInRoom: "One of the sections you want isn't in this room.",
  notOwner: "You can only change your own listing.",
  alreadyWithdrawn: "That listing was withdrawn.",
  notFound: "No listing with that id is in this room.",
};

type Failure = { ok: false; status: 400 | 403 | 404; error: string };
type ListingSuccess = { ok: true; listing: ListingRecord };

export type ListingResult = ListingSuccess | Failure;

type ListingMeta = {
  id: number;
  roomId: number;
  memberId: number | null;
  withdrawnAt: string | null;
};

function clean(value: string): string {
  return value.trim();
}

export function validateListingInput(input: ListingInput): { ok: true; value: ListingInput } | Failure {
  const displayName = clean(input.displayName);
  if (!displayName) return { ok: false, status: 400, error: listingMessages.nameRequired };
  if (displayName.length > NAME_LIMIT) return { ok: false, status: 400, error: listingMessages.nameTooLong };

  const have = clean(input.have);
  if (!have) return { ok: false, status: 400, error: listingMessages.haveRequired };

  const wants = input.wants.map(clean);
  if (wants.length === 0) return { ok: false, status: 400, error: listingMessages.wantsRequired };
  if (wants.some((label) => label.length === 0)) {
    return { ok: false, status: 400, error: listingMessages.wantsBlank };
  }
  if (new Set(wants).size !== wants.length) {
    return { ok: false, status: 400, error: listingMessages.duplicateWant };
  }
  if (wants.includes(have)) return { ok: false, status: 400, error: listingMessages.wantIsHave };

  return { ok: true, value: { displayName, have, wants } };
}

function sectionId(db: SqliteDatabase, roomId: number, label: string): number | null {
  const row = db
    .prepare<[number, string], { id: number }>("SELECT id FROM sections WHERE room_id = ? AND label = ?")
    .get(roomId, label);
  return row?.id ?? null;
}

function resolveSections(
  db: SqliteDatabase,
  roomId: number,
  input: ListingInput,
): { ok: true; haveId: number; wantIds: number[] } | Failure {
  const haveId = sectionId(db, roomId, input.have);
  if (haveId === null) return { ok: false, status: 400, error: listingMessages.haveNotInRoom };

  const wantIds: number[] = [];
  for (const label of input.wants) {
    const id = sectionId(db, roomId, label);
    if (id === null) return { ok: false, status: 400, error: listingMessages.wantNotInRoom };
    wantIds.push(id);
  }
  return { ok: true, haveId, wantIds };
}

type ListingRow = { id: number; display_name: string; have_label: string };
type WantRow = { listing_id: number; label: string };

// A committed listing stays in the table, but it is no longer an open seat.
const OPEN_LISTING = `
  listings.room_id = ?
  AND listings.withdrawn_at IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM swap_members
    JOIN swaps ON swaps.id = swap_members.swap_id
    WHERE swap_members.listing_id = listings.id
      AND swaps.status = 'committed'
  )
`;

export function openListings(db: SqliteDatabase, roomId: number): ListingRecord[] {
  const listings = db
    .prepare<[number], ListingRow>(
      `SELECT listings.id, listings.display_name, sections.label AS have_label
       FROM listings
       JOIN sections ON sections.id = listings.have_section_id
       WHERE ${OPEN_LISTING}
       ORDER BY listings.id`,
    )
    .all(roomId);

  const wants = db
    .prepare<[number], WantRow>(
      `SELECT listing_wants.listing_id, sections.label AS label
       FROM listing_wants
       JOIN listings ON listings.id = listing_wants.listing_id
       JOIN sections ON sections.id = listing_wants.section_id
       WHERE ${OPEN_LISTING}
       ORDER BY listing_wants.id`,
    )
    .all(roomId);

  const wantsByListing = new Map<number, string[]>();
  for (const want of wants) {
    const list = wantsByListing.get(want.listing_id);
    if (list) list.push(want.label);
    else wantsByListing.set(want.listing_id, [want.label]);
  }

  return listings.map((listing) => ({
    id: listing.id,
    displayName: listing.display_name,
    have: listing.have_label,
    wants: wantsByListing.get(listing.id) ?? [],
  }));
}

function listingMeta(db: SqliteDatabase, listingId: number): ListingMeta | null {
  const row = db
    .prepare<[number], { id: number; room_id: number; member_id: number | null; withdrawn_at: string | null }>(
      "SELECT id, room_id, member_id, withdrawn_at FROM listings WHERE id = ?",
    )
    .get(listingId);
  if (!row) return null;
  return {
    id: row.id,
    roomId: row.room_id,
    memberId: row.member_id,
    withdrawnAt: row.withdrawn_at,
  };
}

function ownedListing(
  db: SqliteDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
): { ok: true; meta: ListingMeta } | Failure {
  const meta = listingMeta(db, listingId);
  if (!meta || meta.roomId !== roomId) {
    return { ok: false, status: 404, error: listingMessages.notFound };
  }
  if (meta.memberId !== memberId) {
    return { ok: false, status: 403, error: listingMessages.notOwner };
  }
  if (meta.withdrawnAt) {
    return { ok: false, status: 400, error: listingMessages.alreadyWithdrawn };
  }
  return { ok: true, meta };
}

function readOpenListing(db: SqliteDatabase, roomId: number, listingId: number): ListingRecord | null {
  return openListings(db, roomId).find((listing) => listing.id === listingId) ?? null;
}

export function createListing(
  db: SqliteDatabase,
  roomId: number,
  memberId: number | null,
  input: ListingInput,
): ListingResult {
  const parsed = validateListingInput(input);
  if (!parsed.ok) return parsed;
  const sections = resolveSections(db, roomId, parsed.value);
  if (!sections.ok) return sections;

  const insert = db.transaction(() => {
    const info = db
      .prepare("INSERT INTO listings (room_id, member_id, display_name, have_section_id) VALUES (?, ?, ?, ?)")
      .run(roomId, memberId, parsed.value.displayName, sections.haveId);
    const id = Number(info.lastInsertRowid);
    const insertWant = db.prepare("INSERT INTO listing_wants (listing_id, section_id) VALUES (?, ?)");
    for (const wantId of sections.wantIds) insertWant.run(id, wantId);
    return id;
  });
  const listingId = insert();

  const listing = readOpenListing(db, roomId, listingId);
  if (!listing) throw new Error(`Listing ${listingId} was inserted and then missing.`);
  return { ok: true, listing };
}

export function updateListing(
  db: SqliteDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
  input: ListingInput,
): ListingResult {
  const owned = ownedListing(db, roomId, memberId, listingId);
  if (!owned.ok) return owned;

  const parsed = validateListingInput(input);
  if (!parsed.ok) return parsed;
  const sections = resolveSections(db, roomId, parsed.value);
  if (!sections.ok) return sections;

  const update = db.transaction(() => {
    db.prepare("UPDATE listings SET display_name = ?, have_section_id = ? WHERE id = ?").run(
      parsed.value.displayName,
      sections.haveId,
      listingId,
    );
    db.prepare("DELETE FROM listing_wants WHERE listing_id = ?").run(listingId);
    const insertWant = db.prepare("INSERT INTO listing_wants (listing_id, section_id) VALUES (?, ?)");
    for (const wantId of sections.wantIds) insertWant.run(listingId, wantId);
  });
  update();

  const listing = readOpenListing(db, roomId, listingId);
  if (!listing) throw new Error(`Listing ${listingId} was updated and then missing.`);
  return { ok: true, listing };
}

export function withdrawListing(
  db: SqliteDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
): { ok: true; id: number } | Failure {
  const owned = ownedListing(db, roomId, memberId, listingId);
  if (!owned.ok) return owned;

  db.prepare(
    "UPDATE listings SET withdrawn_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND withdrawn_at IS NULL",
  ).run(listingId);

  return { ok: true, id: listingId };
}
