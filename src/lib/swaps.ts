import type { SqliteDatabase } from "./db";
import { openListings } from "./listings";
import { chooseSwaps } from "./matcher";
import type { SwapDecision, SwapMember, SwapRecord, SwapStatus } from "./types";

export const swapMessages = {
  badSwapId: "That swap id isn't a number.",
  notFound: "No swap with that id is in this room.",
  notMember: "Only people in this swap can confirm or decline it.",
  alreadyDeclined: "That swap was declined.",
  alreadyCommitted: "That swap is already committed.",
  alreadyConfirmed: "You already confirmed this swap.",
};

type ActionFailure = { ok: false; status: 400 | 403 | 404; error: string };
type ActionSuccess = { ok: true; swap: SwapRecord };
export type SwapActionResult = ActionSuccess | ActionFailure;

type MemberRow = {
  swap_id: number;
  status: string;
  listing_id: number;
  display_name: string;
  have_label: string;
  member_id: number | null;
  decision: string | null;
};

type SeatRow = {
  listing_id: number;
  member_id: number | null;
};

type EventKind = "propose" | "confirm" | "decline" | "commit";

function asStatus(value: string): SwapStatus {
  if (value === "proposed" || value === "committed" || value === "declined") return value;
  throw new Error(`Swap status ${value} is not one this app writes.`);
}

function asDecision(value: string | null): SwapDecision {
  if (value === "confirmed" || value === "declined") return value;
  return "pending";
}

// Proposed and committed listings are held. A decline puts them back.
function heldListingIds(db: SqliteDatabase, roomId: number): number[] {
  const rows = db
    .prepare<[number], { listing_id: number }>(
      `SELECT swap_members.listing_id AS listing_id
       FROM swap_members
       JOIN swaps ON swaps.id = swap_members.swap_id
       WHERE swaps.room_id = ?
         AND swaps.status IN ('proposed', 'committed')`,
    )
    .all(roomId);
  return rows.map((row) => row.listing_id);
}

export function roomSwaps(db: SqliteDatabase, roomId: number, memberId: number): SwapRecord[] {
  const rows = db
    .prepare<[number], MemberRow>(
      `SELECT swaps.id AS swap_id,
              swaps.status AS status,
              swap_members.listing_id AS listing_id,
              listings.display_name AS display_name,
              listings.member_id AS member_id,
              sections.label AS have_label,
              swap_decisions.decision AS decision
       FROM swaps
       JOIN swap_members ON swap_members.swap_id = swaps.id
       JOIN listings ON listings.id = swap_members.listing_id
       JOIN sections ON sections.id = listings.have_section_id
       LEFT JOIN swap_decisions
         ON swap_decisions.swap_id = swaps.id
        AND swap_decisions.listing_id = swap_members.listing_id
       WHERE swaps.room_id = ?
       ORDER BY swaps.id, swap_members.position`,
    )
    .all(roomId);

  const swaps: SwapRecord[] = [];
  for (const row of rows) {
    const member: SwapMember = {
      listingId: row.listing_id,
      displayName: row.display_name,
      have: row.have_label,
      decision: asDecision(row.decision),
      yours: row.member_id !== null && row.member_id === memberId,
    };
    const last = swaps[swaps.length - 1];
    if (last && last.id === row.swap_id) last.members.push(member);
    else swaps.push({ id: row.swap_id, status: asStatus(row.status), members: [member] });
  }
  return swaps;
}

function writeEvent(
  db: SqliteDatabase,
  event: {
    roomId: number;
    swapId: number;
    kind: EventKind;
    memberId: number | null;
    listingId: number | null;
  },
) {
  db.prepare(
    `INSERT INTO swap_events (room_id, swap_id, kind, member_id, listing_id)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(event.roomId, event.swapId, event.kind, event.memberId, event.listingId);
}

// Files a proposal and leaves every listing open. A listing that is already
// in a proposed or committed swap is skipped, so running this again does not
// insert a copy. Each new swap gets one propose row in the audit log.
export function proposeSwaps(db: SqliteDatabase, roomId: number, memberId: number): SwapRecord[] {
  const propose = db.transaction(() => {
    const taken = new Set(heldListingIds(db, roomId));
    const available = openListings(db, roomId).filter((listing) => !taken.has(listing.id));
    const chosen = chooseSwaps(available);

    const insertSwap = db.prepare("INSERT INTO swaps (room_id, status) VALUES (?, 'proposed')");
    const insertMember = db.prepare(
      "INSERT INTO swap_members (swap_id, listing_id, position) VALUES (?, ?, ?)",
    );
    for (const cycle of chosen) {
      const info = insertSwap.run(roomId);
      const swapId = Number(info.lastInsertRowid);
      cycle.listingIds.forEach((listingId, position) => {
        insertMember.run(swapId, listingId, position);
      });
      writeEvent(db, { roomId, swapId, kind: "propose", memberId, listingId: null });
    }

    return roomSwaps(db, roomId, memberId);
  });

  return propose();
}

function seats(db: SqliteDatabase, swapId: number): SeatRow[] {
  return db
    .prepare<[number], SeatRow>(
      `SELECT swap_members.listing_id AS listing_id,
              listings.member_id AS member_id
       FROM swap_members
       JOIN listings ON listings.id = swap_members.listing_id
       WHERE swap_members.swap_id = ?
       ORDER BY swap_members.position`,
    )
    .all(swapId);
}

function decisionFor(db: SqliteDatabase, swapId: number, listingId: number): string | null {
  const row = db
    .prepare<[number, number], { decision: string }>(
      "SELECT decision FROM swap_decisions WHERE swap_id = ? AND listing_id = ?",
    )
    .get(swapId, listingId);
  return row?.decision ?? null;
}

function confirmedCount(db: SqliteDatabase, swapId: number): number {
  const row = db
    .prepare<[number], { n: number }>(
      "SELECT COUNT(*) AS n FROM swap_decisions WHERE swap_id = ? AND decision = 'confirmed'",
    )
    .get(swapId);
  return row?.n ?? 0;
}

function loadSwap(db: SqliteDatabase, roomId: number, memberId: number, swapId: number): SwapRecord {
  const swap = roomSwaps(db, roomId, memberId).find((item) => item.id === swapId);
  if (!swap) throw new Error(`Swap ${swapId} was in the room and then missing.`);
  return swap;
}

function swapStatus(db: SqliteDatabase, roomId: number, swapId: number): string | null {
  const row = db
    .prepare<[number, number], { status: string }>(
      "SELECT status FROM swaps WHERE id = ? AND room_id = ?",
    )
    .get(swapId, roomId);
  return row?.status ?? null;
}

// BEGIN IMMEDIATE so two confirms can't both read "proposed" and both write
// a commit. The status update only matches a proposed row, and the commit
// event is inserted only when that update changes a row.
export function confirmSwap(
  db: SqliteDatabase,
  roomId: number,
  memberId: number,
  swapId: number,
): SwapActionResult {
  const run = db.transaction((): SwapActionResult => {
    const status = swapStatus(db, roomId, swapId);
    if (!status) return { ok: false, status: 404, error: swapMessages.notFound };

    const people = seats(db, swapId);
    const mine = people.filter((seat) => seat.member_id === memberId);
    if (mine.length === 0) return { ok: false, status: 403, error: swapMessages.notMember };

    if (status === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };
    if (status === "committed") return { ok: true, swap: loadSwap(db, roomId, memberId, swapId) };

    // Check every seat before writing. A returned error commits the
    // transaction, so a late return would keep a partial confirm.
    const toConfirm: number[] = [];
    for (const seat of mine) {
      const prior = decisionFor(db, swapId, seat.listing_id);
      if (prior === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };
      if (prior === "confirmed") continue;
      toConfirm.push(seat.listing_id);
    }

    const insertDecision = db.prepare(
      "INSERT INTO swap_decisions (swap_id, listing_id, decision) VALUES (?, ?, 'confirmed')",
    );
    for (const listingId of toConfirm) {
      insertDecision.run(swapId, listingId);
      writeEvent(db, { roomId, swapId, kind: "confirm", memberId, listingId });
    }

    if (confirmedCount(db, swapId) === people.length) {
      const updated = db
        .prepare("UPDATE swaps SET status = 'committed' WHERE id = ? AND status = 'proposed'")
        .run(swapId);
      if (updated.changes === 1) {
        writeEvent(db, { roomId, swapId, kind: "commit", memberId, listingId: null });
      }
    }

    return { ok: true, swap: loadSwap(db, roomId, memberId, swapId) };
  });

  return run.immediate();
}

export function declineSwap(
  db: SqliteDatabase,
  roomId: number,
  memberId: number,
  swapId: number,
): SwapActionResult {
  const run = db.transaction((): SwapActionResult => {
    const status = swapStatus(db, roomId, swapId);
    if (!status) return { ok: false, status: 404, error: swapMessages.notFound };

    const mine = seats(db, swapId).filter((seat) => seat.member_id === memberId);
    if (mine.length === 0) return { ok: false, status: 403, error: swapMessages.notMember };

    if (status === "committed") return { ok: false, status: 400, error: swapMessages.alreadyCommitted };
    if (status === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };

    const toDecline: number[] = [];
    for (const seat of mine) {
      const prior = decisionFor(db, swapId, seat.listing_id);
      if (prior === "confirmed") return { ok: false, status: 400, error: swapMessages.alreadyConfirmed };
      if (prior === "declined") continue;
      toDecline.push(seat.listing_id);
    }

    const insertDecision = db.prepare(
      "INSERT INTO swap_decisions (swap_id, listing_id, decision) VALUES (?, ?, 'declined')",
    );
    for (const listingId of toDecline) {
      insertDecision.run(swapId, listingId);
      writeEvent(db, { roomId, swapId, kind: "decline", memberId, listingId });
    }

    db.prepare("UPDATE swaps SET status = 'declined' WHERE id = ? AND status = 'proposed'").run(swapId);
    return { ok: true, swap: loadSwap(db, roomId, memberId, swapId) };
  });

  return run.immediate();
}
