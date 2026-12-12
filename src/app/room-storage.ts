import type { SectionRecord } from "@/lib/types";

const STORAGE_KEY = "bear-swap-room";

// Join and create return the section list. The listing and swap reads do not,
// so the room page keeps it here for the form. `mine` is only a hint for
// which rows to show edit buttons on. The API still checks the session.
export type StoredRoom = {
  name: string;
  joinCode: string;
  sections: SectionRecord[];
  mine: number[];
};

function isSection(value: unknown): value is SectionRecord {
  if (!value || typeof value !== "object") return false;
  const section = value as SectionRecord;
  return typeof section.id === "number" && typeof section.label === "string";
}

function isStoredRoom(value: unknown): value is StoredRoom {
  if (!value || typeof value !== "object") return false;
  const room = value as StoredRoom;
  return (
    typeof room.name === "string" &&
    typeof room.joinCode === "string" &&
    Array.isArray(room.sections) &&
    room.sections.every(isSection) &&
    Array.isArray(room.mine) &&
    room.mine.every((id) => typeof id === "number")
  );
}

export function readStoredRoom(code: string): StoredRoom | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isStoredRoom(parsed)) return null;
    if (parsed.joinCode.toUpperCase() !== code.toUpperCase()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeStoredRoom(room: StoredRoom) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(room));
  } catch {
    // Private mode can reject the write. The open page still has the list.
  }
}
