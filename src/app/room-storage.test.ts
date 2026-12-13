import { afterEach, expect, test, vi } from "vitest";
import { readStoredRoom, writeStoredRoom, type StoredRoom } from "./room-storage";

const cedar: StoredRoom = {
  name: "CS 61B discussions (Cedar)",
  joinCode: "CEDAR2",
  sections: [{ id: 1, label: "101 · Tue 9:00-10:00" }],
  mine: [7],
};

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("the room page can read back the sections it stored", () => {
  writeStoredRoom(cedar);

  expect(readStoredRoom("cedar2")).toEqual(cedar);
  expect(readStoredRoom("ASPEN4")).toBeNull();
});

test("a broken or partial stored value is ignored", () => {
  localStorage.setItem("bear-swap-room", "{");
  expect(readStoredRoom("CEDAR2")).toBeNull();

  localStorage.setItem("bear-swap-room", JSON.stringify({ name: "CS 61B" }));
  expect(readStoredRoom("CEDAR2")).toBeNull();

  localStorage.setItem("bear-swap-room", JSON.stringify({ ...cedar, sections: [{ id: "101" }] }));
  expect(readStoredRoom("CEDAR2")).toBeNull();
});

test("a storage write that throws does not take down the page", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });

  expect(() => writeStoredRoom(cedar)).not.toThrow();
  expect(readStoredRoom("CEDAR2")).toBeNull();
});
