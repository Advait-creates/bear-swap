import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { chooseSwaps, type MatchListing } from "@/lib/matcher";
import type { SwapRecord } from "@/lib/types";
import { SwapCards } from "./swap-cards";

afterEach(() => {
  cleanup();
});

type NamedListing = MatchListing & { displayName: string };

// Frozen matcher inputs. The arrows below are whatever chooseSwaps returns
// for these rows, not an order typed in by hand.
const rotation: NamedListing[] = [
  { id: 1, displayName: "Alice", have: "101", wants: ["102"] },
  { id: 2, displayName: "Bob", have: "102", wants: ["103"] },
  { id: 3, displayName: "Cara", have: "103", wants: ["101"] },
];

const trade: NamedListing[] = [
  { id: 4, displayName: "Dana", have: "201", wants: ["202"] },
  { id: 5, displayName: "Evan", have: "202", wants: ["201"] },
];

function toSwap(listings: NamedListing[], id: number): SwapRecord {
  const chosen = chooseSwaps(listings);
  const cycle = chosen[0];
  if (!cycle) throw new Error("fixture did not produce a swap");
  return {
    id,
    status: "proposed",
    members: cycle.listingIds.map((listingId) => {
      const listing = listings.find((item) => item.id === listingId);
      if (!listing) throw new Error(`missing listing ${listingId}`);
      return {
        listingId,
        displayName: listing.displayName,
        have: listing.have,
        decision: "pending" as const,
        yours: false,
      };
    }),
  };
}

test("renders a mutual swap and a rotation from the matcher fixture", () => {
  expect(chooseSwaps(trade)).toEqual([{ listingIds: [4, 5] }]);
  expect(chooseSwaps(rotation)).toEqual([{ listingIds: [1, 2, 3] }]);

  render(<SwapCards swaps={[toSwap(trade, 1), toSwap(rotation, 2)]} />);

  expect(screen.getByRole("heading", { name: "Mutual swap" })).toBeDefined();
  expect(screen.getByText("Dana <-> Evan")).toBeDefined();
  expect(screen.getByText("Dana has 201 and would take 202.")).toBeDefined();
  expect(screen.getByText("Evan has 202 and would take 201.")).toBeDefined();

  expect(screen.getByRole("heading", { name: "Rotation" })).toBeDefined();
  expect(screen.getByText("Alice -> Bob -> Cara -> Alice")).toBeDefined();
  expect(screen.getByText("Alice has 101 and would take 102.")).toBeDefined();
  expect(screen.getByText("Bob has 102 and would take 103.")).toBeDefined();
  expect(screen.getByText("Cara has 103 and would take 101.")).toBeDefined();
});

test("shows confirm and decline only on a pending swap you are in", () => {
  const tradeSwap = toSwap(trade, 1);
  tradeSwap.members[0] = { ...tradeSwap.members[0], yours: true };
  const onConfirm = vi.fn();
  const onDecline = vi.fn();

  render(<SwapCards swaps={[tradeSwap]} onConfirm={onConfirm} onDecline={onDecline} />);

  expect(screen.getByText("Pending")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Dana <-> Evan" }));
  expect(onConfirm).toHaveBeenCalledWith(1);
  fireEvent.click(screen.getByRole("button", { name: "Decline Dana <-> Evan" }));
  expect(onDecline).toHaveBeenCalledWith(1);
});

test("hides the buttons once you have confirmed, or the swap is finished", () => {
  const waiting = toSwap(trade, 1);
  waiting.members[0] = { ...waiting.members[0], yours: true, decision: "confirmed" };
  const { unmount } = render(<SwapCards swaps={[waiting]} />);
  expect(screen.getByText("You confirmed. Waiting on the others.")).toBeDefined();
  expect(screen.getByText("Confirmed")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Confirm Dana <-> Evan" })).toBeNull();
  unmount();

  const committed = toSwap(trade, 2);
  committed.status = "committed";
  committed.members = committed.members.map((member) => ({
    ...member,
    yours: true,
    decision: "confirmed" as const,
  }));
  const committedView = render(<SwapCards swaps={[committed]} />);
  expect(screen.getByText("Committed")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Confirm Dana <-> Evan" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Decline Dana <-> Evan" })).toBeNull();
  expect(screen.queryByText("Contact the other people in this swap")).toBeNull();
  committedView.unmount();

  const declined = toSwap(trade, 3);
  declined.status = "declined";
  declined.members[1] = { ...declined.members[1], yours: true, decision: "declined" };
  render(<SwapCards swaps={[declined]} />);
  expect(screen.getByRole("article", { name: "Mutual swap: Dana <-> Evan (Declined)" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Decline Dana <-> Evan" })).toBeNull();
});

test("does not offer confirm on someone else's pending swap", () => {
  render(<SwapCards swaps={[toSwap(trade, 1)]} />);
  expect(screen.getByText("Pending")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Confirm Dana <-> Evan" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Decline Dana <-> Evan" })).toBeNull();
});

test("says when no swaps have been proposed", () => {
  render(<SwapCards swaps={[]} />);
  expect(screen.getByText("No proposed swaps yet.")).toBeDefined();
  expect(screen.queryByRole("heading", { name: "Mutual swap" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Rotation" })).toBeNull();
});
