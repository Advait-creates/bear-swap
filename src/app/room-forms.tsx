"use client";

import { useState, type FormEvent } from "react";
import type { RoomRecord } from "@/lib/types";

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

function RoomDetails({ room, lead }: { room: RoomRecord; lead: string }) {
  return (
    <div className="mt-4 rounded-md bg-panel px-4 py-3">
      <p className="leading-7">{lead}</p>
      <p className="mt-2 font-mono text-xl tracking-widest">{room.joinCode}</p>
      <h3 className="mt-4 text-base font-semibold">{room.name}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 leading-7">
        {room.sections.map((section) => (
          <li key={section.id}>{section.label}</li>
        ))}
      </ul>
      {room.listings.length === 0 ? (
        <p className="mt-3 leading-7 text-muted">Nobody has posted a listing in this room yet.</p>
      ) : (
        <ul className="mt-3 list-disc space-y-1 pl-5 leading-7">
          {room.listings.map((listing) => (
            <li key={listing.id}>
              <span className="font-medium">{listing.displayName}</span>
              {" has "}
              {listing.have}
              {", wants "}
              {listing.wants.join(", ")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RoomForms() {
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [created, setCreated] = useState<RoomRecord | null>(null);
  const [joined, setJoined] = useState<RoomRecord | null>(null);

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
        setCreated(null);
        setCreateError(payload.error ?? "Could not create the room.");
        return;
      }
      setCreated(payload.room);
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
        setJoined(null);
        setJoinError(payload.error ?? "Could not join that room.");
        return;
      }
      setJoined(payload.room);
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
        {created ? <RoomDetails room={created} lead="Share this code so other people can join." /> : null}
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
        {joined ? <RoomDetails room={joined} lead="This room is open." /> : null}
      </form>
    </div>
  );
}
