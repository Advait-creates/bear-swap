import type { SqliteDatabase } from "./db";
import { authorizeRoom } from "./listing-handlers";
import { proposeSwaps } from "./swaps";

export function handleMatch(request: Request, db: SqliteDatabase, code: string): Response {
  const auth = authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ swaps: proposeSwaps(db, auth.roomId) });
}
