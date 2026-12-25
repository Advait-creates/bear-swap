import { getDatabase, PGLITE_PATH } from "../src/lib/db";
import { rosters, seedDatabase } from "../src/lib/seed";

async function main() {
  const db = await getDatabase();
  const summary = await seedDatabase(db);
  const where = process.env.DATABASE_URL?.trim() ? "Postgres" : PGLITE_PATH;

  console.log(
    `Seeded ${summary.rooms} rooms, ${summary.sections} sections, and ${summary.listings} listings into ${where}.`,
  );
  for (const roster of rosters) {
    console.log(`  ${roster.joinCode}  ${roster.name}`);
  }
  console.log("Running this again resets those two rooms. Other rooms are left alone.");

  await db.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
