import type { SqliteDatabase } from "./db";
import { createMember, createRoom, joinRoom, roomMessages } from "./rooms";
import { withSession } from "./session";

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

export async function handleCreateRoom(request: Request, db: SqliteDatabase): Promise<Response> {
  const body = await readJsonObject(request);
  if (!body.ok) return Response.json({ error: body.error }, { status: 400 });

  if (typeof body.value.name !== "string") {
    return Response.json({ error: "Enter a room name." }, { status: 400 });
  }
  if (!Array.isArray(body.value.sections) || body.value.sections.some((item) => typeof item !== "string")) {
    return Response.json({ error: "Sections should be a list of labels." }, { status: 400 });
  }

  const result = createRoom(db, {
    name: body.value.name,
    sections: body.value.sections,
  });
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });
  const memberId = createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }, { status: 201 }), {
    memberId,
    roomId: result.room.id,
  });
}

export async function handleJoinRoom(request: Request, db: SqliteDatabase): Promise<Response> {
  const body = await readJsonObject(request);
  if (!body.ok) return Response.json({ error: body.error }, { status: 400 });

  if (typeof body.value.code !== "string") {
    return Response.json({ error: "Enter a join code." }, { status: 400 });
  }

  const result = joinRoom(db, body.value.code);
  if (!result.ok) {
    const status = result.error === roomMessages.unknownCode ? 404 : 400;
    return Response.json({ error: result.error }, { status });
  }
  const memberId = createMember(db, result.room.id);
  return withSession(Response.json({ room: result.room }), {
    memberId,
    roomId: result.room.id,
  });
}
