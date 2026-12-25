import { openDatabase, type AppDatabase } from "./db";

export async function freshDb(): Promise<AppDatabase> {
  return openDatabase();
}

export async function closeDb(db: AppDatabase): Promise<void> {
  await db.close();
}
