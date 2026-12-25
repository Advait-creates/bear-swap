"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ListingRecord, RoomRecord, SectionRecord, SwapRecord } from "@/lib/types";
import { readStoredRoom, writeStoredRoom, type StoredRoom } from "./room-storage";
import { SwapCards, type SwapClick } from "./swap-cards";

const shell = "mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-10 sm:px-6 sm:py-16";

const primaryButton =
  "min-h-11 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

const secondaryButton =
  "min-h-11 rounded-md border border-line px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

const fieldClass =
  "mt-2 w-full rounded-md border border-line bg-background px-3 py-2 outline-none focus-visible:border-accent";

type Phase = { kind: "loading" } | { kind: "denied"; message: string } | { kind: "ready" };

type RoomData =
  | { ok: true; listings: ListingRecord[]; swaps: SwapRecord[] }
  | { ok: false; status: number; message: string };

async function readBody<T>(response: Response): Promise<T & { error?: string }> {
  try {
    return (await response.json()) as T & { error?: string };
  } catch {
    return { error: "The server sent a response that was not JSON." } as T & { error?: string };
  }
}

async function enterRoom(code: string): Promise<{ ok: true; room: RoomRecord } | { ok: false; message: string }> {
  const response = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
  const body = await readBody<{ room?: RoomRecord }>(response);
  if (!response.ok || !body.room) {
    return { ok: false, message: body.error ?? "Could not open this room." };
  }
  return { ok: true, room: body.room };
}

async function loadRoomData(code: string): Promise<RoomData> {
  const [listingsResponse, swapsResponse] = await Promise.all([
    fetch(`/api/rooms/${encodeURIComponent(code)}/listings`),
    fetch(`/api/rooms/${encodeURIComponent(code)}/swaps`),
  ]);

  const listingsBody = await readBody<{ listings?: ListingRecord[] }>(listingsResponse);
  if (!listingsResponse.ok || !listingsBody.listings) {
    return {
      ok: false,
      status: listingsResponse.status,
      message: listingsBody.error ?? "Could not load this room.",
    };
  }

  const swapsBody = await readBody<{ swaps?: SwapRecord[] }>(swapsResponse);
  if (!swapsResponse.ok || !swapsBody.swaps) {
    return {
      ok: false,
      status: swapsResponse.status,
      message: swapsBody.error ?? "Could not load proposed swaps.",
    };
  }

  return { ok: true, listings: listingsBody.listings, swaps: swapsBody.swaps };
}

function storedFromRoom(room: RoomRecord, mine: number[]): StoredRoom {
  return {
    name: room.name,
    joinCode: room.joinCode,
    sections: room.sections,
    mine,
  };
}

function matchesFilter(listing: ListingRecord, query: string): boolean {
  if (!query) return true;
  const haystack = [listing.displayName, listing.have, ...listing.wants].join(" ").toLowerCase();
  return haystack.includes(query);
}

export function RoomScreen({ code }: { code: string }) {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [room, setRoom] = useState<StoredRoom | null>(null);
  const [listings, setListings] = useState<ListingRecord[]>([]);
  const [swaps, setSwaps] = useState<SwapRecord[]>([]);
  const [displayName, setDisplayName] = useState("");
  const [contact, setContact] = useState("");
  const [have, setHave] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [wantsText, setWantsText] = useState("");
  const [filter, setFilter] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [swapError, setSwapError] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [deciding, setDeciding] = useState<{ id: number; action: SwapClick } | null>(null);
  const [saving, setSaving] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<number | null>(null);
  const [matching, setMatching] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  function remember(next: StoredRoom) {
    writeStoredRoom(next);
    setRoom(next);
  }

  async function refresh(): Promise<boolean> {
    const result = await loadRoomData(code);
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        setPhase({ kind: "denied", message: result.message });
      }
      return false;
    }
    setListings(result.listings);
    setSwaps(result.swaps);
    return true;
  }

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const stored = readStoredRoom(code);
      if (!cancelled && stored) setRoom(stored);
      try {
        const entered = await enterRoom(code);
        if (cancelled) return;
        if (!entered.ok) {
          setPhase({ kind: "denied", message: entered.message });
          return;
        }
        remember(storedFromRoom(entered.room, stored?.mine ?? []));

        const result = await loadRoomData(code);
        if (cancelled) return;
        if (!result.ok) {
          setPhase({ kind: "denied", message: result.message });
          return;
        }
        setListings(result.listings);
        setSwaps(result.swaps);
        const mine = result.listings.filter((listing) => listing.yours).map((listing) => listing.id);
        remember(storedFromRoom(entered.room, mine));
        setPhase({ kind: "ready" });
      } catch {
        if (!cancelled) setPhase({ kind: "denied", message: "Could not reach the server." });
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [code]);

  function toggleWant(label: string) {
    setChecked((current) =>
      current.includes(label) ? current.filter((item) => item !== label) : [...current, label],
    );
  }

  function clearOffer() {
    setEditingId(null);
    setDisplayName("");
    setContact("");
    setHave("");
    setChecked([]);
    setWantsText("");
    setFormError(null);
  }

  function startEdit(listing: ListingRecord) {
    setEditingId(listing.id);
    setDisplayName(listing.displayName);
    setContact(listing.contact ?? "");
    setHave(listing.have);
    setChecked(listing.wants);
    setWantsText(listing.wants.join("\n"));
    setFormError(null);
    formRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const sections = room?.sections ?? [];
    const wants =
      sections.length === 0
        ? wantsText
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
        : sections.map((section) => section.label).filter((label) => checked.includes(label));

    setSaving(true);
    setFormError(null);
    try {
      const editing = editingId !== null;
      const url = editing
        ? `/api/rooms/${encodeURIComponent(code)}/listings/${editingId}`
        : `/api/rooms/${encodeURIComponent(code)}/listings`;
      const response = await fetch(url, {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName, contact, have, wants }),
      });
      const payload = await readBody<{ listing?: ListingRecord }>(response);
      if (!response.ok || !payload.listing) {
        setFormError(payload.error ?? "Could not save the listing.");
        return;
      }
      clearOffer();
      const reloaded = await refresh();
      if (!reloaded) setFormError("Saved the listing, but the room list did not reload.");
    } catch {
      setFormError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  async function onWithdraw(listing: ListingRecord) {
    setWithdrawingId(listing.id);
    setListError(null);
    try {
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/listings/${listing.id}/withdraw`,
        { method: "POST" },
      );
      const payload = await readBody<{ withdrawn?: boolean }>(response);
      if (!response.ok) {
        setListError(payload.error ?? "Could not withdraw that listing.");
        return;
      }
      if (editingId === listing.id) clearOffer();
      const reloaded = await refresh();
      if (!reloaded) setListError("Withdrew the listing, but the room list did not reload.");
    } catch {
      setListError("Could not reach the server.");
    } finally {
      setWithdrawingId(null);
    }
  }

  async function onDecide(swapId: number, action: SwapClick) {
    setDeciding({ id: swapId, action });
    setSwapError(null);
    try {
      const response = await fetch(
        `/api/rooms/${encodeURIComponent(code)}/swaps/${swapId}/${action}`,
        { method: "POST" },
      );
      const payload = await readBody<{ swap?: SwapRecord }>(response);
      if (!response.ok) {
        setSwapError(payload.error ?? "Could not save that decision.");
        return;
      }
      const reloaded = await refresh();
      if (!reloaded) setSwapError("Saved your decision, but the room did not reload.");
    } catch {
      setSwapError("Could not reach the server.");
    } finally {
      setDeciding(null);
    }
  }

  async function onMatch() {
    setMatching(true);
    setMatchError(null);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(code)}/match`, { method: "POST" });
      const payload = await readBody<{ swaps?: SwapRecord[] }>(response);
      if (!response.ok || !payload.swaps) {
        setMatchError(payload.error ?? "Could not look for swaps.");
        return;
      }
      setSwaps(payload.swaps);
    } catch {
      setMatchError("Could not reach the server.");
    } finally {
      setMatching(false);
    }
  }

  async function onCopyLink() {
    const url = `${window.location.origin}/rooms/${encodeURIComponent(room?.joinCode || code)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  const query = filter.trim().toLowerCase();
  const visible = useMemo(
    () => listings.filter((listing) => matchesFilter(listing, query)),
    [listings, query],
  );

  if (phase.kind === "loading") {
    return (
      <main className={shell}>
        <p className="text-sm font-medium text-accent">bear-swap</p>
        <p className="mt-4 leading-7">Loading the room...</p>
      </main>
    );
  }

  if (phase.kind === "denied") {
    return (
      <main className={shell}>
        <p className="text-sm font-medium text-accent">bear-swap</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">This room isn&apos;t open</h1>
        <p role="alert" className="mt-4 font-medium leading-7 text-danger">
          {phase.message}
        </p>
        <Link href="/" className="mt-6 text-sm font-medium text-accent underline underline-offset-2">
          Back to join or create a room
        </Link>
      </main>
    );
  }

  const sections = room?.sections ?? [];
  const title = room?.name ? room.name : "Room";
  const joinCode = room?.joinCode || code;

  return (
    <main className={shell}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-accent">bear-swap</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance">{title}</h1>
        </div>
        <Link href="/" className="text-sm font-medium text-accent underline underline-offset-2">
          Home
        </Link>
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="leading-7">
          <span className="text-muted">Join code </span>
          <span className="font-mono text-xl tracking-widest">{joinCode}</span>
        </p>
        <button type="button" onClick={() => void onCopyLink()} className={`${secondaryButton} w-full sm:w-auto`}>
          {copyState === "copied" ? "Link copied" : "Copy room link"}
        </button>
      </div>
      <p className="mt-2 leading-7 text-muted">
        Share this code or the room link with other people in the class. A new visitor can post a
        listing as soon as the page opens.
      </p>
      {copyState === "failed" ? (
        <p role="alert" className="mt-2 font-medium leading-7 text-danger">
          Could not copy the link. Copy the address from the browser bar instead.
        </p>
      ) : null}

      <section className="mt-12" aria-labelledby="listing-form-heading">
        <h2 id="listing-form-heading" className="text-lg font-semibold">
          {editingId === null ? "Post a listing" : "Edit your listing"}
        </h2>
        <p className="mt-3 leading-7 text-muted">
          Say which section you have, which ones you would take instead, and how the other people
          should reach you after a swap commits. Your contact stays private until then.
        </p>
        <form
          ref={formRef}
          onSubmit={onSubmit}
          noValidate
          className="mt-4"
          aria-describedby={formError ? "listing-error" : undefined}
        >
          <label className="block text-sm font-medium" htmlFor="listing-name">
            Name to show
          </label>
          <input
            id="listing-name"
            name="displayName"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            autoComplete="nickname"
            className={fieldClass}
          />
          <label className="mt-4 block text-sm font-medium" htmlFor="listing-contact">
            Berkeley email or Discord handle
          </label>
          <input
            id="listing-contact"
            name="contact"
            value={contact}
            onChange={(event) => setContact(event.target.value)}
            autoComplete="email"
            className={fieldClass}
          />
          {sections.length > 0 ? (
            <SectionChoices
              sections={sections}
              have={have}
              checked={checked}
              onHave={setHave}
              onToggle={toggleWant}
            />
          ) : (
            <SectionText
              have={have}
              wantsText={wantsText}
              onHave={setHave}
              onWantsText={setWantsText}
            />
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="submit" disabled={saving} className={`${primaryButton} w-full sm:w-auto`}>
              {saving ? "Saving..." : editingId === null ? "Post listing" : "Save changes"}
            </button>
            {editingId !== null ? (
              <button type="button" onClick={clearOffer} className={`${secondaryButton} w-full sm:w-auto`}>
                Cancel
              </button>
            ) : null}
          </div>
          {formError ? (
            <p id="listing-error" role="alert" className="mt-3 font-medium leading-7 text-danger">
              {formError}
            </p>
          ) : null}
        </form>
      </section>

      <section className="mt-12" aria-labelledby="listings-heading">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h2 id="listings-heading" className="text-lg font-semibold">
            Open listings
          </h2>
          <label className="block w-full text-sm font-medium sm:max-w-xs" htmlFor="listing-filter">
            Filter listings
            <input
              id="listing-filter"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Name or section"
              className={fieldClass}
            />
          </label>
        </div>
        {listings.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">No open listings yet. Post the section you have.</p>
        ) : visible.length === 0 ? (
          <p className="mt-3 leading-7 text-muted">No listings match that filter.</p>
        ) : (
          <ul className="mt-4 grid gap-3">
            {visible.map((listing) => (
              <li key={listing.id} className="rounded-md border border-line bg-panel px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-medium">{listing.displayName}</h3>
                  {listing.yours ? <span className="badge badge-pending">Your listing</span> : null}
                </div>
                <p className="mt-1 leading-7">Has {listing.have}</p>
                <p className="leading-7">Would take {listing.wants.join(", ")}</p>
                {listing.yours && listing.contact ? (
                  <p className="leading-7 text-muted">Your contact: {listing.contact}</p>
                ) : null}
                {listing.yours ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => startEdit(listing)} className={secondaryButton}>
                      Edit <span className="sr-only">{listing.displayName}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onWithdraw(listing)}
                      disabled={withdrawingId === listing.id}
                      className={secondaryButton}
                    >
                      {withdrawingId === listing.id ? "Withdrawing..." : "Withdraw"}{" "}
                      <span className="sr-only">{listing.displayName}</span>
                    </button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {listError ? (
          <p role="alert" className="mt-3 font-medium leading-7 text-danger">
            {listError}
          </p>
        ) : null}
      </section>

      <section className="mt-12" aria-labelledby="swaps-heading">
        <h2 id="swaps-heading" className="text-lg font-semibold">
          Proposed swaps
        </h2>
        <p className="mt-3 leading-7 text-muted">
          Find swaps looks for two people who want each other&apos;s section, or three people who
          can rotate. If you are in a swap, confirm it or decline it. It goes through only when
          everyone confirms. Declining puts those listings back up for another match, and a
          committed listing leaves the open list. Contact handles appear only after the swap
          commits, and only for people in that cycle.
        </p>
        <button
          type="button"
          onClick={() => void onMatch()}
          disabled={matching}
          className={`${primaryButton} mt-4 w-full sm:w-auto`}
        >
          {matching ? "Finding swaps..." : "Find swaps"}
        </button>
        {matchError ? (
          <p role="alert" className="mt-3 font-medium leading-7 text-danger">
            {matchError}
          </p>
        ) : null}
        {swapError ? (
          <p role="alert" className="mt-3 font-medium leading-7 text-danger">
            {swapError}
          </p>
        ) : null}
        <SwapCards
          swaps={swaps}
          busy={deciding}
          onConfirm={(id) => void onDecide(id, "confirm")}
          onDecline={(id) => void onDecide(id, "decline")}
        />
      </section>
    </main>
  );
}

function SectionChoices({
  sections,
  have,
  checked,
  onHave,
  onToggle,
}: {
  sections: SectionRecord[];
  have: string;
  checked: string[];
  onHave: (value: string) => void;
  onToggle: (label: string) => void;
}) {
  return (
    <>
      <label className="mt-4 block text-sm font-medium" htmlFor="listing-have">
        Section you have
      </label>
      <select
        id="listing-have"
        name="have"
        value={have}
        onChange={(event) => onHave(event.target.value)}
        className={fieldClass}
      >
        <option value="">Choose a section</option>
        {sections.map((section) => (
          <option key={section.id} value={section.label}>
            {section.label}
          </option>
        ))}
      </select>
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">Sections you would take</legend>
        <p className="mt-2 text-sm leading-6 text-muted">
          Check every section you would take. The one you already have cannot be one of them.
        </p>
        <div className="mt-2 grid gap-1 sm:grid-cols-2">
          {sections.map((section) => (
            <label key={section.id} className="flex min-h-11 items-center gap-3 leading-6">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={checked.includes(section.label)}
                onChange={() => onToggle(section.label)}
              />
              <span>{section.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}

function SectionText({
  have,
  wantsText,
  onHave,
  onWantsText,
}: {
  have: string;
  wantsText: string;
  onHave: (value: string) => void;
  onWantsText: (value: string) => void;
}) {
  return (
    <>
      <label className="mt-4 block text-sm font-medium" htmlFor="listing-have">
        Section you have
      </label>
      <input
        id="listing-have"
        name="have"
        value={have}
        onChange={(event) => onHave(event.target.value)}
        autoComplete="off"
        className={fieldClass}
      />
      <label className="mt-4 block text-sm font-medium" htmlFor="listing-wants">
        Sections you would take
      </label>
      <textarea
        id="listing-wants"
        name="wants"
        rows={4}
        value={wantsText}
        onChange={(event) => onWantsText(event.target.value)}
        className={fieldClass}
      />
      <p className="mt-2 text-sm leading-6 text-muted">One section per line. Use the room&apos;s labels.</p>
    </>
  );
}
