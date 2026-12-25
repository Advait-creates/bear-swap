import type { AppDatabase } from "./db";
import type { ListingInput, ListingRecord } from "./types";

const NAME_LIMIT = 80;
const CONTACT_LIMIT = 120;

export const listingMessages = {
  nameRequired: "Enter the name to show on your listing.",
  nameTooLong: "That name is too long. Keep it to 80 characters.",
  contactRequired: "Add a Berkeley email or Discord handle so the other people can reach you after a swap.",
  contactTooLong: "That contact is too long. Keep it to 120 characters.",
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

  const contact = clean(input.contact);
  if (!contact) return { ok: false, status: 400, error: listingMessages.contactRequired };
  if (contact.length > CONTACT_LIMIT) return { ok: false, status: 400, error: listingMessages.contactTooLong };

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

  return { ok: true, value: { displayName, have, wants, contact } };
}

async function sectionId(db: AppDatabase, roomId: number, label: string): Promise<number | null> {
  const row = await db.one<{ id: number }>("SELECT id FROM sections WHERE room_id = $1 AND label = $2", [
    roomId,
    label,
  ]);
  return row?.id ?? null;
}

async function resolveSections(
  db: AppDatabase,
  roomId: number,
  input: ListingInput,
): Promise<{ ok: true; haveId: number; wantIds: number[] } | Failure> {
  const haveId = await sectionId(db, roomId, input.have);
  if (haveId === null) return { ok: false, status: 400, error: listingMessages.haveNotInRoom };

  const wantIds: number[] = [];
  for (const label of input.wants) {
    const id = await sectionId(db, roomId, label);
    if (id === null) return { ok: false, status: 400, error: listingMessages.wantNotInRoom };
    wantIds.push(id);
  }
  return { ok: true, haveId, wantIds };
}

type ListingRow = {
  id: number;
  display_name: string;
  have_label: string;
  member_id: number | null;
  contact: string;
};
type WantRow = { listing_id: number; label: string };

// A committed listing stays in the table, but it is no longer an open seat.
const OPEN_LISTING = `
  listings.room_id = $1
  AND listings.withdrawn_at IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM swap_members
    JOIN swaps ON swaps.id = swap_members.swap_id
    WHERE swap_members.listing_id = listings.id
      AND swaps.status = 'committed'
  )
`;

function toListing(row: ListingRow, wants: string[], memberId: number | null): ListingRecord {
  const yours = memberId !== null && row.member_id === memberId;
  const listing: ListingRecord = {
    id: row.id,
    displayName: row.display_name,
    have: row.have_label,
    wants,
    yours,
  };
  if (yours) listing.contact = row.contact;
  return listing;
}

export async function openListings(
  db: AppDatabase,
  roomId: number,
  memberId: number | null = null,
): Promise<ListingRecord[]> {
  const listings = await db.query<ListingRow>(
    `SELECT listings.id, listings.display_name, listings.member_id, listings.contact, sections.label AS have_label
     FROM listings
     JOIN sections ON sections.id = listings.have_section_id
     WHERE ${OPEN_LISTING}
     ORDER BY listings.id`,
    [roomId],
  );

  const wants = await db.query<WantRow>(
    `SELECT listing_wants.listing_id, sections.label AS label
     FROM listing_wants
     JOIN listings ON listings.id = listing_wants.listing_id
     JOIN sections ON sections.id = listing_wants.section_id
     WHERE ${OPEN_LISTING}
     ORDER BY listing_wants.id`,
    [roomId],
  );

  const wantsByListing = new Map<number, string[]>();
  for (const want of wants) {
    const list = wantsByListing.get(want.listing_id);
    if (list) list.push(want.label);
    else wantsByListing.set(want.listing_id, [want.label]);
  }

  return listings.map((listing) => toListing(listing, wantsByListing.get(listing.id) ?? [], memberId));
}

async function listingMeta(db: AppDatabase, listingId: number): Promise<ListingMeta | null> {
  const row = await db.one<{
    id: number;
    room_id: number;
    member_id: number | null;
    withdrawn_at: string | null;
  }>("SELECT id, room_id, member_id, withdrawn_at FROM listings WHERE id = $1", [listingId]);
  if (!row) return null;
  return {
    id: row.id,
    roomId: row.room_id,
    memberId: row.member_id,
    withdrawnAt: row.withdrawn_at,
  };
}

async function ownedListing(
  db: AppDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
): Promise<{ ok: true; meta: ListingMeta } | Failure> {
  const meta = await listingMeta(db, listingId);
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

async function readOpenListing(
  db: AppDatabase,
  roomId: number,
  listingId: number,
  memberId: number | null,
): Promise<ListingRecord | null> {
  return (await openListings(db, roomId, memberId)).find((listing) => listing.id === listingId) ?? null;
}

export async function createListing(
  db: AppDatabase,
  roomId: number,
  memberId: number | null,
  input: ListingInput,
): Promise<ListingResult> {
  const parsed = validateListingInput(input);
  if (!parsed.ok) return parsed;
  const sections = await resolveSections(db, roomId, parsed.value);
  if (!sections.ok) return sections;

  const listingId = await db.transaction(async (tx) => {
    const inserted = await tx.one<{ id: number }>(
      `INSERT INTO listings (room_id, member_id, display_name, contact, have_section_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [roomId, memberId, parsed.value.displayName, parsed.value.contact, sections.haveId],
    );
    if (!inserted) throw new Error("Listing insert did not return an id.");
    for (const wantId of sections.wantIds) {
      await tx.run("INSERT INTO listing_wants (listing_id, section_id) VALUES ($1, $2)", [inserted.id, wantId]);
    }
    return inserted.id;
  });

  const listing = await readOpenListing(db, roomId, listingId, memberId);
  if (!listing) throw new Error(`Listing ${listingId} was inserted and then missing.`);
  return { ok: true, listing };
}

export async function updateListing(
  db: AppDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
  input: ListingInput,
): Promise<ListingResult> {
  const owned = await ownedListing(db, roomId, memberId, listingId);
  if (!owned.ok) return owned;

  const parsed = validateListingInput(input);
  if (!parsed.ok) return parsed;
  const sections = await resolveSections(db, roomId, parsed.value);
  if (!sections.ok) return sections;

  await db.transaction(async (tx) => {
    await tx.run("UPDATE listings SET display_name = $1, contact = $2, have_section_id = $3 WHERE id = $4", [
      parsed.value.displayName,
      parsed.value.contact,
      sections.haveId,
      listingId,
    ]);
    await tx.run("DELETE FROM listing_wants WHERE listing_id = $1", [listingId]);
    for (const wantId of sections.wantIds) {
      await tx.run("INSERT INTO listing_wants (listing_id, section_id) VALUES ($1, $2)", [listingId, wantId]);
    }
  });

  const listing = await readOpenListing(db, roomId, listingId, memberId);
  if (!listing) throw new Error(`Listing ${listingId} was updated and then missing.`);
  return { ok: true, listing };
}

export async function withdrawListing(
  db: AppDatabase,
  roomId: number,
  memberId: number,
  listingId: number,
): Promise<{ ok: true; id: number } | Failure> {
  const owned = await ownedListing(db, roomId, memberId, listingId);
  if (!owned.ok) return owned;

  await db.run(
    `UPDATE listings
     SET withdrawn_at = to_char(timezone('utc', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
     WHERE id = $1 AND withdrawn_at IS NULL`,
    [listingId],
  );

  return { ok: true, id: listingId };
}
