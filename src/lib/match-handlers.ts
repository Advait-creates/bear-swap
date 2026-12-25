import type { AppDatabase } from "./db";
import { authorizeRoom } from "./listing-handlers";
import { proposeSwaps, roomSwaps } from "./swaps";

export async function handleMatch(request: Request, db: AppDatabase, code: string): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ swaps: await proposeSwaps(db, auth.roomId, auth.memberId) });
}

export async function handleListSwaps(request: Request, db: AppDatabase, code: string): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ swaps: await roomSwaps(db, auth.roomId, auth.memberId) });
}
