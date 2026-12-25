// @vitest-environment node

import { expect, test } from "vitest";
import { openDatabase } from "./db";
import { handleCreateRoom, handleDemoRoom, handleEnterRoom, handleJoinRoom } from "./room-handlers";
import { roomMessages } from "./rooms";
import { SESSION_COOKIE, cookieValue, verifySession } from "./session";

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("creating a room returns a unique-looking join code", async () => {
  const db = await openDatabase();
  const response = await handleCreateRoom(
    post("http://localhost/api/rooms", {
      name: "CS 61B discussions",
      sections: ["101", "102"],
    }),
    db,
  );

  expect(response.status).toBe(201);
  const payload = (await response.json()) as { room: { joinCode: string; sections: { label: string }[] } };
  expect(payload.room.joinCode).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
  expect(payload.room.sections.map((section) => section.label)).toEqual(["101", "102"]);
  await db.close();
});

test("join rejects a bad code and an unknown code", async () => {
  const db = await openDatabase();
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61B", sections: ["101"] }),
    db,
  );
  const room = (await created.json()) as { room: { joinCode: string; name: string } };

  const malformed = await handleJoinRoom(post("http://localhost/api/rooms/join", { code: "nope!" }), db);
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ error: roomMessages.invalidCode });

  const missing = await handleJoinRoom(post("http://localhost/api/rooms/join", { code: "ZZZZZ2" }), db);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: roomMessages.unknownCode });

  const joined = await handleJoinRoom(
    post("http://localhost/api/rooms/join", { code: room.room.joinCode.toLowerCase() }),
    db,
  );
  expect(joined.status).toBe(200);
  const payload = (await joined.json()) as { room: { name: string } };
  expect(payload.room.name).toBe("CS 61B");
  await db.close();
});

test("a direct room visit issues a session, and a later visit keeps it", async () => {
  const db = await openDatabase();
  const created = await handleCreateRoom(
    post("http://localhost/api/rooms", { name: "CS 61B", sections: ["101"] }),
    db,
  );
  const room = (await created.json()) as { room: { id: number; joinCode: string } };

  const first = await handleEnterRoom(new Request(`http://localhost/api/rooms/${room.room.joinCode}`), db, room.room.joinCode);
  expect(first.status).toBe(200);
  const firstCookie = first.headers.get("set-cookie") ?? "";
  expect(firstCookie).toContain("HttpOnly");
  const firstSession = verifySession(cookieValue(new Request("http://localhost/", { headers: { Cookie: firstCookie.split(";")[0] ?? "" } }), SESSION_COOKIE) ?? "");
  expect(firstSession?.roomId).toBe(room.room.id);

  const again = await handleEnterRoom(
    new Request(`http://localhost/api/rooms/${room.room.joinCode}`, {
      headers: { Cookie: firstCookie.split(";")[0] ?? "" },
    }),
    db,
    room.room.joinCode,
  );
  expect(again.status).toBe(200);
  expect(again.headers.get("set-cookie")).toBeNull();
  await db.close();
});

test("the demo route seeds Cedar and opens it", async () => {
  const db = await openDatabase();
  const response = await handleDemoRoom(new Request("http://localhost/api/demo", { method: "POST" }), db);
  expect(response.status).toBe(200);
  const payload = (await response.json()) as { room: { joinCode: string; listings: unknown[] } };
  expect(payload.room.joinCode).toBe("CEDAR2");
  expect(payload.room.listings.length).toBeGreaterThan(0);
  expect(response.headers.get("set-cookie")).toContain("HttpOnly");
  await db.close();
});
