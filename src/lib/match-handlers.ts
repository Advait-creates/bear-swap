import type { SqliteDatabase } from "./db";
import { authorizeRoom } from "./listing-handlers";
import { proposeSwaps, roomSwaps } from "./swaps";

export function handleMatch(request: Request, db: SqliteDatabase, code: string): Response {
  const auth = authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ swaps: proposeSwaps(db, auth.roomId, auth.memberId) });
}

export function handleListSwaps(request: Request, db: SqliteDatabase, code: string): Response {
  const auth = authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ swaps: roomSwaps(db, auth.roomId, auth.memberId) });
}
