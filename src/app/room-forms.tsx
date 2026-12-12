"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { RoomRecord } from "@/lib/types";
import { writeStoredRoom } from "./room-storage";

type RoomResponse = { room?: RoomRecord; error?: string };

async function postJson(url: string, body: unknown): Promise<{ status: number; payload: RoomResponse }> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let payload: RoomResponse = {};
  try {
    payload = (await response.json()) as RoomResponse;
  } catch {
    payload = { error: "The server sent a response that was not JSON." };
  }
  return { status: response.status, payload };
}

export function RoomForms() {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);

  function openRoom(room: RoomRecord) {
    writeStoredRoom({
      name: room.name,
      joinCode: room.joinCode,
      sections: room.sections,
      mine: [],
    });
    router.push(`/rooms/${room.joinCode}`);
  }

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "");
    const sections = String(form.get("sections") ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    setCreating(true);
    setCreateError(null);
    try {
      const { payload, status } = await postJson("/api/rooms", { name, sections });
      if (status >= 400 || !payload.room) {
        setCreateError(payload.error ?? "Could not create the room.");
        return;
      }
      openRoom(payload.room);
    } catch {
      setCreateError("Could not reach the server.");
    } finally {
      setCreating(false);
    }
  }

  async function onJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const code = String(form.get("code") ?? "");

    setJoining(true);
    setJoinError(null);
    try {
      const { payload, status } = await postJson("/api/rooms/join", { code });
      if (status >= 400 || !payload.room) {
        setJoinError(payload.error ?? "Could not join that room.");
        return;
      }
      openRoom(payload.room);
    } catch {
      setJoinError("Could not reach the server.");
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="mt-8 grid gap-10">
      <form onSubmit={onCreate} aria-labelledby="create-room-heading">
        <h3 id="create-room-heading" className="text-base font-semibold">
          Create a room
        </h3>
        <label className="mt-4 block text-sm font-medium" htmlFor="room-name">
          Room name
        </label>
        <input
          id="room-name"
          name="name"
          required
          autoComplete="off"
          className="mt-2 w-full rounded-md border border-stone-300 bg-background px-3 py-2 outline-none focus-visible:border-accent"
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="room-sections">
          Sections
        </label>
        <textarea
          id="room-sections"
          name="sections"
          required
          rows={5}
          placeholder={"101 · Tue 9:00-10:00\n102 · Tue 11:00-12:00"}
          className="mt-2 w-full rounded-md border border-stone-300 bg-background px-3 py-2 outline-none focus-visible:border-accent"
        />
        <p className="mt-2 text-sm leading-6 text-muted">One section per line.</p>
        <button
          type="submit"
          disabled={creating}
          className="mt-4 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background disabled:opacity-60"
        >
          {creating ? "Creating..." : "Create room"}
        </button>
        {createError ? (
          <p role="alert" className="mt-3 leading-7">
            {createError}
          </p>
        ) : null}
      </form>

      <form onSubmit={onJoin} aria-labelledby="join-room-heading">
        <h3 id="join-room-heading" className="text-base font-semibold">
          Join with a code
        </h3>
        <label className="mt-4 block text-sm font-medium" htmlFor="join-code">
          Join code
        </label>
        <input
          id="join-code"
          name="code"
          required
          autoComplete="off"
          spellCheck={false}
          className="mt-2 w-full rounded-md border border-stone-300 bg-background px-3 py-2 font-mono uppercase outline-none focus-visible:border-accent"
        />
        <button
          type="submit"
          disabled={joining}
          className="mt-4 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background disabled:opacity-60"
        >
          {joining ? "Joining..." : "Join room"}
        </button>
        {joinError ? (
          <p role="alert" className="mt-3 leading-7">
            {joinError}
          </p>
        ) : null}
      </form>
    </div>
  );
}
