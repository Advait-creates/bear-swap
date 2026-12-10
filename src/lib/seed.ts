import type { SqliteDatabase } from "./db";
import { addListing, deleteRoom, insertRoom } from "./rooms";
import type { ListingInput } from "./types";

export type Roster = {
  name: string;
  joinCode: string;
  sections: string[];
  listings: ListingInput[];
};

// Fictional CS 61B discussion rosters. Names, times, and section numbers
// are made up so the app can be demoed without anyone's real enrollment.
export const rosters: Roster[] = [
  {
    name: "CS 61B discussions (Cedar)",
    joinCode: "CEDAR2",
    sections: [
      "101 · Tue 9:00-10:00",
      "102 · Tue 11:00-12:00",
      "103 · Wed 2:00-3:00",
      "104 · Thu 3:00-4:00",
      "105 · Fri 10:00-11:00",
    ],
    listings: [
      {
        displayName: "Maya Chen",
        have: "101 · Tue 9:00-10:00",
        wants: ["103 · Wed 2:00-3:00", "104 · Thu 3:00-4:00"],
      },
      {
        displayName: "Luis Ortega",
        have: "102 · Tue 11:00-12:00",
        wants: ["101 · Tue 9:00-10:00"],
      },
      {
        displayName: "Priya Shah",
        have: "103 · Wed 2:00-3:00",
        wants: ["105 · Fri 10:00-11:00", "101 · Tue 9:00-10:00"],
      },
      {
        displayName: "Jonah Ellis",
        have: "104 · Thu 3:00-4:00",
        wants: ["102 · Tue 11:00-12:00"],
      },
      {
        displayName: "Samira Haddad",
        have: "105 · Fri 10:00-11:00",
        wants: ["103 · Wed 2:00-3:00"],
      },
      {
        displayName: "Theo Park",
        have: "102 · Tue 11:00-12:00",
        wants: ["104 · Thu 3:00-4:00", "105 · Fri 10:00-11:00"],
      },
    ],
  },
  {
    name: "CS 61B discussions (Aspen)",
    joinCode: "ASPEN4",
    sections: [
      "201 · Mon 1:00-2:00",
      "202 · Tue 4:00-5:00",
      "203 · Wed 9:00-10:00",
      "204 · Thu 11:00-12:00",
    ],
    listings: [
      {
        displayName: "Avery Brooks",
        have: "201 · Mon 1:00-2:00",
        wants: ["203 · Wed 9:00-10:00"],
      },
      {
        displayName: "Nico Alvarez",
        have: "202 · Tue 4:00-5:00",
        wants: ["201 · Mon 1:00-2:00", "204 · Thu 11:00-12:00"],
      },
      {
        displayName: "Hana Ito",
        have: "203 · Wed 9:00-10:00",
        wants: ["202 · Tue 4:00-5:00"],
      },
      {
        displayName: "Devon Blake",
        have: "204 · Thu 11:00-12:00",
        wants: ["201 · Mon 1:00-2:00"],
      },
      {
        displayName: "Riley Okonkwo",
        have: "201 · Mon 1:00-2:00",
        wants: ["204 · Thu 11:00-12:00"],
      },
    ],
  },
];

export function seedDatabase(db: SqliteDatabase): { rooms: number; sections: number; listings: number } {
  const seed = db.transaction(() => {
    for (const roster of rosters) {
      const existing = db
        .prepare<[string], { id: number }>("SELECT id FROM rooms WHERE join_code = ?")
        .get(roster.joinCode);
      if (existing) deleteRoom(db, existing.id);
      const room = insertRoom(db, roster.name, roster.joinCode, roster.sections);
      for (const listing of roster.listings) {
        addListing(db, room.id, listing);
      }
    }
  });
  seed();

  return {
    rooms: rosters.length,
    sections: rosters.reduce((count, roster) => count + roster.sections.length, 0),
    listings: rosters.reduce((count, roster) => count + roster.listings.length, 0),
  };
}
