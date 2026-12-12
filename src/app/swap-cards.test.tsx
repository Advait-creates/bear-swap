import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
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
      return { listingId, displayName: listing.displayName, have: listing.have };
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

test("says when no swaps have been proposed", () => {
  render(<SwapCards swaps={[]} />);
  expect(screen.getByText("No proposed swaps yet.")).toBeDefined();
  expect(screen.queryByRole("heading", { name: "Mutual swap" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Rotation" })).toBeNull();
});
