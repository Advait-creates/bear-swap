import type { SqliteDatabase } from "./db";
import { authorizeRoom } from "./listing-handlers";
import { confirmSwap, declineSwap, swapMessages } from "./swaps";

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

function parseSwapId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) return null;
  return id;
}

function decide(
  request: Request,
  db: SqliteDatabase,
  code: string,
  swapIdRaw: string,
  action: "confirm" | "decline",
): Response {
  const auth = authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;

  const swapId = parseSwapId(swapIdRaw);
  if (swapId === null) return fail(400, swapMessages.badSwapId);

  const result =
    action === "confirm"
      ? confirmSwap(db, auth.roomId, auth.memberId, swapId)
      : declineSwap(db, auth.roomId, auth.memberId, swapId);
  if (!result.ok) return fail(result.status, result.error);
  return Response.json({ swap: result.swap });
}

export function handleConfirmSwap(
  request: Request,
  db: SqliteDatabase,
  code: string,
  swapIdRaw: string,
): Response {
  return decide(request, db, code, swapIdRaw, "confirm");
}

export function handleDeclineSwap(
  request: Request,
  db: SqliteDatabase,
  code: string,
  swapIdRaw: string,
): Response {
  return decide(request, db, code, swapIdRaw, "decline");
}
