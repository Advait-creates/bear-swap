import { canonicalJoinCode } from "./codes";
import type { AppDatabase } from "./db";
import { createListing, listingMessages, openListings, updateListing, withdrawListing } from "./listings";
import { readJsonObject } from "./room-handlers";
import { findMember, joinRoom, roomMessages } from "./rooms";
import { SESSION_COOKIE, cookieValue, verifySession } from "./session";
import type { ListingInput, ListingRecord } from "./types";

export const authMessages = {
  joinFirst: "Join the room before doing that.",
  badSession: "That session isn't valid. Join the room again.",
  wrongRoom: "That session is for a different room.",
  badListingId: "That listing id isn't a number.",
  wantsNotList: "Wants should be a list of section labels.",
};

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status });
}

type Auth =
  | { ok: true; roomId: number; memberId: number; listings: ListingRecord[] }
  | { ok: false; response: Response };

export async function authorizeRoom(db: AppDatabase, request: Request, rawCode: string): Promise<Auth> {
  const code = canonicalJoinCode(rawCode);
  if (!code) return { ok: false, response: fail(400, roomMessages.invalidCode) };

  const joined = await joinRoom(db, code);
  if (!joined.ok) {
    const status = joined.error === roomMessages.unknownCode ? 404 : 400;
    return { ok: false, response: fail(status, joined.error) };
  }

  const token = cookieValue(request, SESSION_COOKIE);
  if (token === null) return { ok: false, response: fail(401, authMessages.joinFirst) };

  const session = verifySession(token);
  if (!session) return { ok: false, response: fail(401, authMessages.badSession) };
  if (session.roomId !== joined.room.id) {
    return { ok: false, response: fail(403, authMessages.wrongRoom) };
  }

  const member = await findMember(db, session.memberId);
  if (!member || member.roomId !== joined.room.id) {
    return { ok: false, response: fail(401, authMessages.badSession) };
  }

  return {
    ok: true,
    roomId: joined.room.id,
    memberId: member.id,
    listings: await openListings(db, joined.room.id, member.id),
  };
}

function parseListingId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  if (!Number.isSafeInteger(id)) return null;
  return id;
}

function listingFromBody(
  value: Record<string, unknown>,
): { ok: true; value: ListingInput } | { ok: false; error: string } {
  if (typeof value.displayName !== "string") {
    return { ok: false, error: listingMessages.nameRequired };
  }
  if (typeof value.contact !== "string") {
    return { ok: false, error: listingMessages.contactRequired };
  }
  if (typeof value.have !== "string") {
    return { ok: false, error: listingMessages.haveRequired };
  }
  if (!Array.isArray(value.wants) || value.wants.some((item) => typeof item !== "string")) {
    return { ok: false, error: authMessages.wantsNotList };
  }
  return {
    ok: true,
    value: {
      displayName: value.displayName,
      contact: value.contact,
      have: value.have,
      wants: value.wants,
    },
  };
}

async function readListingBody(
  request: Request,
): Promise<{ ok: true; value: ListingInput } | { ok: false; response: Response }> {
  const body = await readJsonObject(request);
  if (!body.ok) return { ok: false, response: fail(400, body.error) };
  const parsed = listingFromBody(body.value);
  if (!parsed.ok) return { ok: false, response: fail(400, parsed.error) };
  return parsed;
}

export async function handleListListings(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;
  return Response.json({ listings: auth.listings });
}

export async function handleCreateListing(
  request: Request,
  db: AppDatabase,
  code: string,
): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;

  const body = await readListingBody(request);
  if (!body.ok) return body.response;

  const result = await createListing(db, auth.roomId, auth.memberId, body.value);
  if (!result.ok) return fail(result.status, result.error);
  return Response.json({ listing: result.listing }, { status: 201 });
}

export async function handleUpdateListing(
  request: Request,
  db: AppDatabase,
  code: string,
  listingIdRaw: string,
): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;

  const listingId = parseListingId(listingIdRaw);
  if (listingId === null) return fail(400, authMessages.badListingId);

  const body = await readListingBody(request);
  if (!body.ok) return body.response;

  const result = await updateListing(db, auth.roomId, auth.memberId, listingId, body.value);
  if (!result.ok) return fail(result.status, result.error);
  return Response.json({ listing: result.listing });
}

export async function handleWithdrawListing(
  request: Request,
  db: AppDatabase,
  code: string,
  listingIdRaw: string,
): Promise<Response> {
  const auth = await authorizeRoom(db, request, code);
  if (!auth.ok) return auth.response;

  const listingId = parseListingId(listingIdRaw);
  if (listingId === null) return fail(400, authMessages.badListingId);

  const result = await withdrawListing(db, auth.roomId, auth.memberId, listingId);
  if (!result.ok) return fail(result.status, result.error);
  return Response.json({ withdrawn: true, id: result.id });
}
