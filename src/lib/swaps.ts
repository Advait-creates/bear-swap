import type { AppDatabase } from "./db";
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
  contact: string;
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
async function heldListingIds(db: AppDatabase, roomId: number): Promise<number[]> {
  const rows = await db.query<{ listing_id: number }>(
    `SELECT swap_members.listing_id AS listing_id
     FROM swap_members
     JOIN swaps ON swaps.id = swap_members.swap_id
     WHERE swaps.room_id = $1
       AND swaps.status IN ('proposed', 'committed')`,
    [roomId],
  );
  return rows.map((row) => row.listing_id);
}

export async function roomSwaps(db: AppDatabase, roomId: number, memberId: number): Promise<SwapRecord[]> {
  const rows = await db.query<MemberRow>(
    `SELECT swaps.id AS swap_id,
            swaps.status AS status,
            swap_members.listing_id AS listing_id,
            listings.display_name AS display_name,
            listings.member_id AS member_id,
            listings.contact AS contact,
            sections.label AS have_label,
            swap_decisions.decision AS decision
     FROM swaps
     JOIN swap_members ON swap_members.swap_id = swaps.id
     JOIN listings ON listings.id = swap_members.listing_id
     JOIN sections ON sections.id = listings.have_section_id
     LEFT JOIN swap_decisions
       ON swap_decisions.swap_id = swaps.id
      AND swap_decisions.listing_id = swap_members.listing_id
     WHERE swaps.room_id = $1
     ORDER BY swaps.id, swap_members.position`,
    [roomId],
  );

  const grouped: { id: number; status: SwapStatus; rows: MemberRow[] }[] = [];
  for (const row of rows) {
    const last = grouped[grouped.length - 1];
    if (last && last.id === row.swap_id) last.rows.push(row);
    else grouped.push({ id: row.swap_id, status: asStatus(row.status), rows: [row] });
  }

  return grouped.map((group) => {
    const inCycle = group.rows.some((row) => row.member_id !== null && row.member_id === memberId);
    const reveal = group.status === "committed" && inCycle;
    const members: SwapMember[] = group.rows.map((row) => {
      const member: SwapMember = {
        listingId: row.listing_id,
        displayName: row.display_name,
        have: row.have_label,
        decision: asDecision(row.decision),
        yours: row.member_id !== null && row.member_id === memberId,
      };
      if (reveal && row.contact) member.contact = row.contact;
      return member;
    });
    return { id: group.id, status: group.status, members };
  });
}

async function writeEvent(
  db: AppDatabase,
  event: {
    roomId: number;
    swapId: number;
    kind: EventKind;
    memberId: number | null;
    listingId: number | null;
  },
) {
  await db.run(
    `INSERT INTO swap_events (room_id, swap_id, kind, member_id, listing_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [event.roomId, event.swapId, event.kind, event.memberId, event.listingId],
  );
}

// Files a proposal and leaves every listing open. A listing that is already
// in a proposed or committed swap is skipped, so running this again does not
// insert a copy. Each new swap gets one propose row in the audit log.
export async function proposeSwaps(db: AppDatabase, roomId: number, memberId: number): Promise<SwapRecord[]> {
  return db.transaction(async (tx) => {
    await tx.one("SELECT id FROM rooms WHERE id = $1 FOR UPDATE", [roomId]);
    const taken = new Set(await heldListingIds(tx, roomId));
    const available = (await openListings(tx, roomId)).filter((listing) => !taken.has(listing.id));
    const chosen = chooseSwaps(available);

    for (const cycle of chosen) {
      const inserted = await tx.one<{ id: number }>(
        "INSERT INTO swaps (room_id, status) VALUES ($1, 'proposed') RETURNING id",
        [roomId],
      );
      if (!inserted) throw new Error("Swap insert did not return an id.");
      for (const [position, listingId] of cycle.listingIds.entries()) {
        await tx.run("INSERT INTO swap_members (swap_id, listing_id, position) VALUES ($1, $2, $3)", [
          inserted.id,
          listingId,
          position,
        ]);
      }
      await writeEvent(tx, { roomId, swapId: inserted.id, kind: "propose", memberId, listingId: null });
    }

    return roomSwaps(tx, roomId, memberId);
  });
}

async function seats(db: AppDatabase, swapId: number): Promise<SeatRow[]> {
  return db.query<SeatRow>(
    `SELECT swap_members.listing_id AS listing_id,
            listings.member_id AS member_id
     FROM swap_members
     JOIN listings ON listings.id = swap_members.listing_id
     WHERE swap_members.swap_id = $1
     ORDER BY swap_members.position`,
    [swapId],
  );
}

async function decisionFor(db: AppDatabase, swapId: number, listingId: number): Promise<string | null> {
  const row = await db.one<{ decision: string }>(
    "SELECT decision FROM swap_decisions WHERE swap_id = $1 AND listing_id = $2",
    [swapId, listingId],
  );
  return row?.decision ?? null;
}

async function confirmedCount(db: AppDatabase, swapId: number): Promise<number> {
  const row = await db.one<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM swap_decisions WHERE swap_id = $1 AND decision = 'confirmed'",
    [swapId],
  );
  return row?.n ?? 0;
}

async function loadSwap(db: AppDatabase, roomId: number, memberId: number, swapId: number): Promise<SwapRecord> {
  const swap = (await roomSwaps(db, roomId, memberId)).find((item) => item.id === swapId);
  if (!swap) throw new Error(`Swap ${swapId} was in the room and then missing.`);
  return swap;
}

async function swapStatus(db: AppDatabase, roomId: number, swapId: number): Promise<string | null> {
  const row = await db.one<{ status: string }>(
    "SELECT status FROM swaps WHERE id = $1 AND room_id = $2 FOR UPDATE",
    [swapId, roomId],
  );
  return row?.status ?? null;
}

// Lock the swap row so two confirms can't both read "proposed" and both write
// a commit. The status update only matches a proposed row, and the commit
// event is inserted only when that update changes a row.
export async function confirmSwap(
  db: AppDatabase,
  roomId: number,
  memberId: number,
  swapId: number,
): Promise<SwapActionResult> {
  return db.transaction(async (tx) => {
    const status = await swapStatus(tx, roomId, swapId);
    if (!status) return { ok: false, status: 404, error: swapMessages.notFound };

    const people = await seats(tx, swapId);
    const mine = people.filter((seat) => seat.member_id === memberId);
    if (mine.length === 0) return { ok: false, status: 403, error: swapMessages.notMember };

    if (status === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };
    if (status === "committed") return { ok: true, swap: await loadSwap(tx, roomId, memberId, swapId) };

    // Check every seat before writing. A returned error commits the
    // transaction, so a late return would keep a partial confirm.
    const toConfirm: number[] = [];
    for (const seat of mine) {
      const prior = await decisionFor(tx, swapId, seat.listing_id);
      if (prior === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };
      if (prior === "confirmed") continue;
      toConfirm.push(seat.listing_id);
    }

    for (const listingId of toConfirm) {
      await tx.run("INSERT INTO swap_decisions (swap_id, listing_id, decision) VALUES ($1, $2, 'confirmed')", [
        swapId,
        listingId,
      ]);
      await writeEvent(tx, { roomId, swapId, kind: "confirm", memberId, listingId });
    }

    if ((await confirmedCount(tx, swapId)) === people.length) {
      const updated = await tx.run("UPDATE swaps SET status = 'committed' WHERE id = $1 AND status = 'proposed'", [
        swapId,
      ]);
      if (updated === 1) {
        await writeEvent(tx, { roomId, swapId, kind: "commit", memberId, listingId: null });
      }
    }

    return { ok: true, swap: await loadSwap(tx, roomId, memberId, swapId) };
  });
}

export async function declineSwap(
  db: AppDatabase,
  roomId: number,
  memberId: number,
  swapId: number,
): Promise<SwapActionResult> {
  return db.transaction(async (tx) => {
    const status = await swapStatus(tx, roomId, swapId);
    if (!status) return { ok: false, status: 404, error: swapMessages.notFound };

    const mine = (await seats(tx, swapId)).filter((seat) => seat.member_id === memberId);
    if (mine.length === 0) return { ok: false, status: 403, error: swapMessages.notMember };

    if (status === "committed") return { ok: false, status: 400, error: swapMessages.alreadyCommitted };
    if (status === "declined") return { ok: false, status: 400, error: swapMessages.alreadyDeclined };

    const toDecline: number[] = [];
    for (const seat of mine) {
      const prior = await decisionFor(tx, swapId, seat.listing_id);
      if (prior === "confirmed") return { ok: false, status: 400, error: swapMessages.alreadyConfirmed };
      if (prior === "declined") continue;
      toDecline.push(seat.listing_id);
    }

    for (const listingId of toDecline) {
      await tx.run("INSERT INTO swap_decisions (swap_id, listing_id, decision) VALUES ($1, $2, 'declined')", [
        swapId,
        listingId,
      ]);
      await writeEvent(tx, { roomId, swapId, kind: "decline", memberId, listingId });
    }

    await tx.run("UPDATE swaps SET status = 'declined' WHERE id = $1 AND status = 'proposed'", [swapId]);
    return { ok: true, swap: await loadSwap(tx, roomId, memberId, swapId) };
  });
}
