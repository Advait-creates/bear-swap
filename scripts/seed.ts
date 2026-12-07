import path from "node:path";
import { DATABASE_PATH, getDatabase } from "../src/lib/db";
import { rosters, seedDatabase } from "../src/lib/seed";

const db = getDatabase();
const summary = seedDatabase(db);
const where = path.relative(process.cwd(), DATABASE_PATH);

console.log(
  `Seeded ${summary.rooms} rooms, ${summary.sections} sections, and ${summary.listings} listings into ${where}.`,
);
for (const roster of rosters) {
  console.log(`  ${roster.joinCode}  ${roster.name}`);
}
console.log("Running this again resets those two rooms. Other rooms are left alone.");

db.close();
