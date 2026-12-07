// @vitest-environment node

import { expect, test } from "vitest";
import { openDatabase } from "./db";
import { handleCreateRoom, handleJoinRoom } from "./room-handlers";
import { roomMessages } from "./rooms";

function post(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("creating a room returns a unique-looking join code", async () => {
  const db = openDatabase(":memory:");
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
  db.close();
});

test("join rejects a bad code and an unknown code", async () => {
  const db = openDatabase(":memory:");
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
  db.close();
});
