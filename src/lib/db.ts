import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export type SqliteDatabase = Database.Database;

export const DATABASE_PATH = path.join(process.cwd(), "data", "bear-swap.sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  join_code TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  label TEXT NOT NULL,
  UNIQUE (room_id, label)
);

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  member_id INTEGER REFERENCES members(id),
  display_name TEXT NOT NULL,
  have_section_id INTEGER NOT NULL REFERENCES sections(id),
  withdrawn_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS listing_wants (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  section_id INTEGER NOT NULL REFERENCES sections(id),
  UNIQUE (listing_id, section_id)
);

CREATE TABLE IF NOT EXISTS swaps (
  id INTEGER PRIMARY KEY,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  status TEXT NOT NULL DEFAULT 'proposed',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS swap_members (
  id INTEGER PRIMARY KEY,
  swap_id INTEGER NOT NULL REFERENCES swaps(id),
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  position INTEGER NOT NULL,
  UNIQUE (swap_id, listing_id),
  UNIQUE (swap_id, position)
);

CREATE INDEX IF NOT EXISTS sections_room_id ON sections(room_id);
CREATE INDEX IF NOT EXISTS members_room_id ON members(room_id);
CREATE INDEX IF NOT EXISTS listings_room_id ON listings(room_id);
CREATE INDEX IF NOT EXISTS listing_wants_listing_id ON listing_wants(listing_id);
CREATE INDEX IF NOT EXISTS swaps_room_id ON swaps(room_id);
CREATE INDEX IF NOT EXISTS swap_members_swap_id ON swap_members(swap_id);
CREATE INDEX IF NOT EXISTS swap_members_listing_id ON swap_members(listing_id);
`;

// CREATE TABLE IF NOT EXISTS will not add columns to a database from before
// listings had an owner. ALTER keeps that file usable.
function migrate(db: SqliteDatabase) {
  const columns = db.prepare("PRAGMA table_info(listings)").all() as { name: string }[];
  const names = new Set(columns.map((column) => column.name));
  if (!names.has("member_id")) {
    db.exec("ALTER TABLE listings ADD COLUMN member_id INTEGER REFERENCES members(id)");
  }
  if (!names.has("withdrawn_at")) {
    db.exec("ALTER TABLE listings ADD COLUMN withdrawn_at TEXT");
  }
}

export function openDatabase(filename: string): SqliteDatabase {
  if (filename !== ":memory:") {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  if (filename !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

let current: { path: string; db: SqliteDatabase } | null = null;

export function getDatabase(): SqliteDatabase {
  if (current && current.path === DATABASE_PATH && current.db.open) {
    return current.db;
  }
  if (current?.db.open) current.db.close();
  const db = openDatabase(DATABASE_PATH);
  current = { path: DATABASE_PATH, db };
  return db;
}
