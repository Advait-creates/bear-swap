import type { SqliteDatabase } from "./db";
import { openListings } from "./listings";
import { chooseSwaps } from "./matcher";
import type { SwapRecord } from "./types";

type MemberRow = {
  swap_id: number;
  listing_id: number;
  display_name: string;
  have_label: string;
};

function proposedListingIds(db: SqliteDatabase, roomId: number): number[] {
  const rows = db
    .prepare<[number], { listing_id: number }>(
      `SELECT swap_members.listing_id AS listing_id
       FROM swap_members
       JOIN swaps ON swaps.id = swap_members.swap_id
       WHERE swaps.room_id = ? AND swaps.status = 'proposed'`,
    )
    .all(roomId);
  return rows.map((row) => row.listing_id);
}

export function proposedSwaps(db: SqliteDatabase, roomId: number): SwapRecord[] {
  const rows = db
    .prepare<[number], MemberRow>(
      `SELECT swaps.id AS swap_id,
              swap_members.listing_id AS listing_id,
              listings.display_name AS display_name,
              sections.label AS have_label
       FROM swaps
       JOIN swap_members ON swap_members.swap_id = swaps.id
       JOIN listings ON listings.id = swap_members.listing_id
       JOIN sections ON sections.id = listings.have_section_id
       WHERE swaps.room_id = ? AND swaps.status = 'proposed'
       ORDER BY swaps.id, swap_members.position`,
    )
    .all(roomId);

  const swaps: SwapRecord[] = [];
  for (const row of rows) {
    const member = {
      listingId: row.listing_id,
      displayName: row.display_name,
      have: row.have_label,
    };
    const last = swaps[swaps.length - 1];
    if (last && last.id === row.swap_id) last.members.push(member);
    else swaps.push({ id: row.swap_id, status: "proposed", members: [member] });
  }
  return swaps;
}

// Files a proposal and leaves every listing open. A listing that is already
// in a proposed swap is skipped, so running this again does not insert a copy.
export function proposeSwaps(db: SqliteDatabase, roomId: number): SwapRecord[] {
  const propose = db.transaction(() => {
    const taken = new Set(proposedListingIds(db, roomId));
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
    }

    return proposedSwaps(db, roomId);
  });

  return propose();
}
