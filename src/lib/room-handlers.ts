import type { AppDatabase } from "./db";
import { createMember, createRoom, findMember, joinRoom, roomMessages } from "./rooms";
import { ensureDemoRooms } from "./seed";
import { SESSION_COOKIE, cookieValue, verifySession, withSession } from "./session";

export async function readJsonObject(
  request: Request,
): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; error: string }> {
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    return { ok: false, error: "Send a JSON object." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Send a JSON object." };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

export async function handleCreateRoom(request: Request, db: AppDatabase): Promise<Response> {
  const body = await readJsonObject(request);
  if (!body.ok) return Response.json({ error: body.error }, { status: 400 });

  if (typeof body.value.name !== "string") {
    return Response.json({ error: "Enter a room name." }, { status: 400 });
  }
  if (!Array.isArray(body.value.sections) || body.value.sections.some((item) => typeof item !== "string")) {
    return Response.json({ error: "Sections should be a list of labels." }, { status: 400 });
  }

  const result = await createRoom(db, {
    name: body.value.name,
    sections: body.value.sections,
  });
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
  const memberId = await createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }, { status: 201 }), {
    memberId,
    roomId: result.room.id,
  });
}

export async function handleJoinRoom(request: Request, db: AppDatabase): Promise<Response> {
  const body = await readJsonObject(request);
  if (!body.ok) return Response.json({ error: body.error }, { status: 400 });

  if (typeof body.value.code !== "string") {
    return Response.json({ error: "Enter a join code." }, { status: 400 });
  }

  const result = await joinRoom(db, body.value.code);
  if (!result.ok) {
    const status = result.error === roomMessages.unknownCode ? 404 : 400;
    return Response.json({ error: result.error }, { status });
  }
  const memberId = await createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }), {
    memberId,
    roomId: result.room.id,
  });
}

async function existingMember(db: AppDatabase, request: Request, roomId: number): Promise<number | null> {
  const token = cookieValue(request, SESSION_COOKIE);
  if (token === null) return null;
  const session = verifySession(token);
  if (!session || session.roomId !== roomId) return null;
  const member = await findMember(db, session.memberId);
  if (!member || member.roomId !== roomId) return null;
  return member.id;
}

// Direct visits to /rooms/[code] land here. A valid session for this room is
// kept. Anyone else gets a new member and a session cookie, so they can post
// a listing without a separate join step.
export async function handleEnterRoom(request: Request, db: AppDatabase, rawCode: string): Promise<Response> {
  const result = await joinRoom(db, rawCode);
  if (!result.ok) {
    const status = result.error === roomMessages.unknownCode ? 404 : 400;
    return Response.json({ error: result.error }, { status });
  }

  const current = await existingMember(db, request, result.room.id);
  if (current !== null) {
    return Response.json({ room: result.room });
  }

  const memberId = await createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }), {
    memberId,
    roomId: result.room.id,
  });
}

export async function handleDemoRoom(request: Request, db: AppDatabase): Promise<Response> {
  await ensureDemoRooms(db);
  const result = await joinRoom(db, "CEDAR2");
  if (!result.ok) return Response.json({ error: result.error }, { status: 500 });

  const current = await existingMember(db, request, result.room.id);
  if (current !== null) {
    return Response.json({ room: result.room });
  }

  const memberId = await createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }), {
    memberId,
    roomId: result.room.id,
  });
}
