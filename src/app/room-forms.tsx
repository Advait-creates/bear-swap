"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { RoomRecord } from "@/lib/types";
import { writeStoredRoom } from "./room-storage";

type RoomResponse = { room?: RoomRecord; error?: string };

const fieldClass =
  "mt-2 w-full rounded-md border border-line bg-background px-3 py-2 outline-none focus-visible:border-accent";

const primaryButton =
  "min-h-11 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background disabled:opacity-60";

const secondaryButton =
  "min-h-11 rounded-md border border-line px-4 py-2 text-sm font-medium disabled:opacity-60";

async function postJson(url: string, body?: unknown): Promise<{ status: number; payload: RoomResponse }> {
  const response = await fetch(url, {
    method: "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  const [demoing, setDemoing] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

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

  async function onDemo() {
    setDemoing(true);
    setDemoError(null);
    try {
      const { payload, status } = await postJson("/api/demo");
      if (status >= 400 || !payload.room) {
        setDemoError(payload.error ?? "Could not open the demo room.");
        return;
      }
      openRoom(payload.room);
    } catch {
      setDemoError("Could not reach the server.");
    } finally {
      setDemoing(false);
    }
  }

  return (
    <div className="mt-8 grid gap-8 lg:grid-cols-2">
      <form
        onSubmit={onCreate}
        aria-labelledby="create-room-heading"
        className="rounded-md border border-line bg-panel/40 p-4 sm:p-5"
      >
        <h3 id="create-room-heading" className="text-base font-semibold">
          Create a class room
        </h3>
        <label className="mt-4 block text-sm font-medium" htmlFor="room-name">
          Room name
        </label>
        <input
          id="room-name"
          name="name"
          required
          autoComplete="off"
          placeholder="CS 61B discussions"
          className={fieldClass}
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
          className={fieldClass}
        />
        <p className="mt-2 text-sm leading-6 text-muted">One section per line.</p>
        <button type="submit" disabled={creating} className={`${primaryButton} mt-4 w-full sm:w-auto`}>
          {creating ? "Creating..." : "Create room"}
        </button>
        {createError ? (
          <p role="alert" className="mt-3 font-medium leading-7 text-danger">
            {createError}
          </p>
        ) : null}
      </form>

      <div className="grid gap-8">
        <form
          onSubmit={onJoin}
          aria-labelledby="join-room-heading"
          className="rounded-md border border-line bg-panel/40 p-4 sm:p-5"
        >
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
            className={`${fieldClass} font-mono uppercase`}
          />
          <button type="submit" disabled={joining} className={`${primaryButton} mt-4 w-full sm:w-auto`}>
            {joining ? "Joining..." : "Join room"}
          </button>
          {joinError ? (
            <p role="alert" className="mt-3 font-medium leading-7 text-danger">
              {joinError}
            </p>
          ) : null}
        </form>

        <section
          aria-labelledby="demo-room-heading"
          className="rounded-md border border-line bg-panel/40 p-4 sm:p-5"
        >
          <h3 id="demo-room-heading" className="text-base font-semibold">
            Try a sample room
          </h3>
          <p className="mt-3 leading-7 text-muted">
            Cedar is a fictional CS 61B discussion roster. Open it to see
            listings and matching without creating a class first.
          </p>
          <button
            type="button"
            onClick={() => void onDemo()}
            disabled={demoing}
            className={`${secondaryButton} mt-4 w-full sm:w-auto`}
          >
            {demoing ? "Opening demo..." : "Open Cedar demo"}
          </button>
          {demoError ? (
            <p role="alert" className="mt-3 font-medium leading-7 text-danger">
              {demoError}
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
