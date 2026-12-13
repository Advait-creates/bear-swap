// @vitest-environment node

import { afterEach, expect, test } from "vitest";
import { openDatabase } from "./db";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import {
  DEV_SESSION_SECRET,
  SESSION_COOKIE,
  cookieValue,
  sessionCookieHeader,
  sessionSecret,
  signSession,
  verifySession,
} from "./session";

const originalSecret = process.env.SESSION_SECRET;

afterEach(() => {
  if (originalSecret === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = originalSecret;
});

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("a signed session round-trips and a flipped signature does not", () => {
  const token = signSession({ memberId: 4, roomId: 9 });
  expect(verifySession(token)).toEqual({ memberId: 4, roomId: 9 });

  const flipped = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  expect(verifySession(flipped)).toBeNull();
  expect(verifySession("not-a-token")).toBeNull();
  expect(verifySession(`${token}.extra`)).toBeNull();
});

test("a token signed with another secret is rejected", () => {
  process.env.SESSION_SECRET = "one-secret";
  const token = signSession({ memberId: 1, roomId: 2 });
  expect(verifySession(token)?.roomId).toBe(2);

  process.env.SESSION_SECRET = "other-secret";
  expect(verifySession(token)).toBeNull();
});

test("an unset SESSION_SECRET uses the documented dev default", () => {
  delete process.env.SESSION_SECRET;
  expect(sessionSecret()).toBe(DEV_SESSION_SECRET);

  process.env.SESSION_SECRET = "   ";
  expect(sessionSecret()).toBe(DEV_SESSION_SECRET);

  process.env.SESSION_SECRET = "  classroom-secret  ";
  expect(sessionSecret()).toBe("classroom-secret");
});

test("a production cookie is marked Secure", () => {
  const env = process.env as { NODE_ENV?: string };
  const previous = env.NODE_ENV;
  env.NODE_ENV = "production";
  try {
    const header = sessionCookieHeader(signSession({ memberId: 1, roomId: 1 }));
    expect(header).toContain("Secure");
    expect(header).toContain("HttpOnly");
  } finally {
    env.NODE_ENV = previous;
  }
});

test("the session cookie is httpOnly and read back from a Cookie header", () => {
  const token = signSession({ memberId: 3, roomId: 8 });
  const header = sessionCookieHeader(token);
  expect(header).toContain(`${SESSION_COOKIE}=${token}`);
  expect(header).toContain("HttpOnly");
  expect(header).toContain("Path=/");
  expect(header).toContain("SameSite=Lax");
  expect(header).not.toContain("Secure");

  const request = new Request("http://localhost/api/rooms/CEDAR2/listings", {
    headers: { Cookie: `theme=dark; ${SESSION_COOKIE}=${token}` },
  });
  expect(cookieValue(request, SESSION_COOKIE)).toBe(token);
  expect(verifySession(cookieValue(request, SESSION_COOKIE) ?? "")).toEqual({ memberId: 3, roomId: 8 });
  expect(cookieValue(new Request("http://localhost/"), SESSION_COOKIE)).toBeNull();
});

test("joining a room sets a session cookie for a new member", async () => {
  const db = openDatabase(":memory:");
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61B", sections: ["101", "102"] }),
    db,
  );
  const createdCookie = created.headers.get("set-cookie") ?? "";
  expect(created.status).toBe(201);
  expect(createdCookie).toContain("HttpOnly");

  const room = (await created.json()) as { room: { id: number; joinCode: string } };
  const createdSession = verifySession(cookieValue(cookieRequest(createdCookie), SESSION_COOKIE) ?? "");
  expect(createdSession?.roomId).toBe(room.room.id);

  const joined = await handleJoinRoom(
    post("http://localhost/api/rooms/join", { code: room.room.joinCode }),
    db,
  );
  const joinedCookie = joined.headers.get("set-cookie") ?? "";
  const joinedSession = verifySession(cookieValue(cookieRequest(joinedCookie), SESSION_COOKIE) ?? "");
  expect(joined.status).toBe(200);
  expect(joinedSession?.roomId).toBe(room.room.id);
  expect(joinedSession?.memberId).not.toBe(createdSession?.memberId);

  const members = db.prepare("SELECT room_id FROM members ORDER BY id").all() as { room_id: number }[];
  expect(members.map((member) => member.room_id)).toEqual([room.room.id, room.room.id]);
  db.close();
});

function cookieRequest(setCookie: string): Request {
  const pair = setCookie.split(";")[0] ?? "";
  return new Request("http://localhost/", { headers: { Cookie: pair } });
}
