import { expect, test } from "vitest";
import { chooseSwaps, findCycles, type MatchListing } from "./matcher";

function listing(id: number, have: string, wants: string[]): MatchListing {
  return { id, have, wants };
}

test("a 2-way swap", () => {
  const listings = [listing(1, "101", ["102"]), listing(2, "102", ["101"])];
  expect(findCycles(listings)).toEqual([{ listingIds: [1, 2] }]);
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 2] }]);
});

test("a 3-way swap", () => {
  // Passed out of id order, and the rotation is 1 -> 3 -> 2, so a sort of
  // the three ids would be the wrong cycle.
  const listings = [
    listing(2, "102", ["101"]),
    listing(3, "103", ["102"]),
    listing(1, "101", ["103"]),
  ];
  expect(findCycles(listings)).toEqual([{ listingIds: [1, 3, 2] }]);
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 3, 2] }]);
});

test("no cycle", () => {
  const chain = [
    listing(1, "101", ["102"]),
    listing(2, "102", ["103"]),
    listing(3, "103", ["104"]),
  ];
  expect(findCycles(chain)).toEqual([]);
  expect(chooseSwaps(chain)).toEqual([]);
  expect(chooseSwaps([])).toEqual([]);
});

test("a 4-person rotation is not a swap", () => {
  const listings = [
    listing(1, "101", ["102"]),
    listing(2, "102", ["103"]),
    listing(3, "103", ["104"]),
    listing(4, "104", ["101"]),
  ];
  expect(chooseSwaps(listings)).toEqual([]);
});

test("overlapping cycles where only one is selected", () => {
  // 1 can trade with 2 or with 3, not both. Same number of people, so the
  // smaller listing ids win.
  const listings = [
    listing(1, "101", ["102", "103"]),
    listing(2, "102", ["101"]),
    listing(3, "103", ["101"]),
  ];
  expect(findCycles(listings)).toEqual([{ listingIds: [1, 2] }, { listingIds: [1, 3] }]);
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 2] }]);
});

test("a listing never appears in two swaps", () => {
  // (1, 2), (2, 3), and (3, 4) all exist. Taking the middle one blocks both
  // ends, so the packing keeps the two ends and leaves 2 and 3 in one swap each.
  const listings = [
    listing(1, "101", ["102"]),
    listing(2, "102", ["101", "103"]),
    listing(3, "103", ["102", "104"]),
    listing(4, "104", ["103"]),
  ];
  const chosen = chooseSwaps(listings);
  const ids = chosen.flatMap((cycle) => cycle.listingIds);
  expect(new Set(ids).size).toBe(ids.length);
  expect(chosen).toEqual([{ listingIds: [1, 2] }, { listingIds: [3, 4] }]);
});

test("two separate trades beat one rotation of three", () => {
  // 1 -> 2 -> 3 -> 1 moves three people. 1 <-> 4 and 2 <-> 5 move four,
  // and those two trades do not share a listing.
  const listings = [
    listing(1, "101", ["102", "104"]),
    listing(2, "102", ["103", "105"]),
    listing(3, "103", ["101"]),
    listing(4, "104", ["101"]),
    listing(5, "105", ["102"]),
  ];
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 4] }, { listingIds: [2, 5] }]);
});

test("ties between packings go to the earlier listing ids", () => {
  // Both pairings cover all four people: (1, 2)+(3, 4) and (1, 3)+(2, 4).
  const listings = [
    listing(1, "101", ["102", "103"]),
    listing(2, "102", ["101", "104"]),
    listing(3, "103", ["101", "104"]),
    listing(4, "104", ["102", "103"]),
  ];
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 2] }, { listingIds: [3, 4] }]);
});

test("the earlier rotation wins when both directions swap the same three people", () => {
  const listings = [
    listing(1, "101", ["102", "103"]),
    listing(2, "102", ["101", "103"]),
    listing(3, "103", ["101", "102"]),
  ];
  const cycles = findCycles(listings);
  expect(cycles).toContainEqual({ listingIds: [1, 2, 3] });
  expect(cycles).toContainEqual({ listingIds: [1, 3, 2] });
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 2, 3] }]);
});

test("two listings can offer the same section", () => {
  // 2 and 3 both have 102. Only 2 wants 101 back, so there is one trade.
  const listings = [
    listing(1, "101", ["102"]),
    listing(2, "102", ["101"]),
    listing(3, "102", ["104"]),
  ];
  expect(findCycles(listings)).toEqual([{ listingIds: [1, 2] }]);
  expect(chooseSwaps(listings)).toEqual([{ listingIds: [1, 2] }]);
});

test("disjoint trades are all kept", () => {
  const listings: MatchListing[] = [];
  for (let i = 0; i < 8; i++) {
    const have = String(100 + i);
    const other = String(100 + (i % 2 === 0 ? i + 1 : i - 1));
    listings.push(listing(i + 1, have, [other]));
  }
  expect(chooseSwaps(listings)).toEqual([
    { listingIds: [1, 2] },
    { listingIds: [3, 4] },
    { listingIds: [5, 6] },
    { listingIds: [7, 8] },
  ]);
});
