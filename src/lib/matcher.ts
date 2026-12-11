// Open listings are the nodes. An edge A -> B means B's section is one of A's
// wants, so A would take the seat B is offering. A swap is a 2-cycle or a
// 3-cycle in that graph. Longer rotations are left for the people in them.

export type MatchListing = {
  id: number;
  have: string;
  wants: readonly string[];
};

export type Cycle = {
  // Rotation order, starting at the smallest listing id.
  listingIds: number[];
};

function compareIds(a: readonly number[], b: readonly number[]): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

function compareCycles(a: Cycle, b: Cycle): number {
  return compareIds(a.listingIds, b.listingIds);
}

function comparePacks(a: readonly Cycle[], b: readonly Cycle[]): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const diff = compareCycles(a[i], b[i]);
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

function outgoing(listings: readonly MatchListing[]): Map<number, number[]> {
  const holders = new Map<string, number[]>();
  for (const listing of listings) {
    const ids = holders.get(listing.have);
    if (ids) ids.push(listing.id);
    else holders.set(listing.have, [listing.id]);
  }

  const edges = new Map<number, number[]>();
  for (const listing of listings) {
    const next = new Set<number>();
    for (const want of listing.wants) {
      const ids = holders.get(want);
      if (!ids) continue;
      for (const id of ids) {
        if (id !== listing.id) next.add(id);
      }
    }
    edges.set(
      listing.id,
      [...next].sort((left, right) => left - right),
    );
  }
  return edges;
}

function hasEdge(edges: Map<number, number[]>, from: number, to: number): boolean {
  return edges.get(from)?.includes(to) ?? false;
}

function twoCycles(edges: Map<number, number[]>): Cycle[] {
  const cycles: Cycle[] = [];
  const ids = [...edges.keys()].sort((left, right) => left - right);
  for (const a of ids) {
    for (const b of edges.get(a) ?? []) {
      if (b <= a) continue;
      if (hasEdge(edges, b, a)) cycles.push({ listingIds: [a, b] });
    }
  }
  return cycles;
}

function threeCycles(edges: Map<number, number[]>): Cycle[] {
  const cycles: Cycle[] = [];
  const ids = [...edges.keys()].sort((left, right) => left - right);
  for (const a of ids) {
    for (const b of edges.get(a) ?? []) {
      if (b === a) continue;
      for (const c of edges.get(b) ?? []) {
        if (c === a || c === b) continue;
        if (!(a < b && a < c)) continue;
        if (!hasEdge(edges, c, a)) continue;
        cycles.push({ listingIds: [a, b, c] });
      }
    }
  }
  return cycles;
}

export function findCycles(listings: readonly MatchListing[]): Cycle[] {
  const edges = outgoing(listings);
  return [...twoCycles(edges), ...threeCycles(edges)].sort(compareCycles);
}

// Two cycles that share a listing can't both be kept. Grouping the ones
// that touch the same listings lets a room of separate trades skip one
// big search.
function conflictGroups(cycles: readonly Cycle[]): Cycle[][] {
  const touched = new Map<number, number[]>();
  cycles.forEach((cycle, index) => {
    for (const id of cycle.listingIds) {
      const indexes = touched.get(id);
      if (indexes) indexes.push(index);
      else touched.set(id, [index]);
    }
  });

  const neighbors: number[][] = cycles.map(() => []);
  for (const indexes of touched.values()) {
    for (let i = 1; i < indexes.length; i++) {
      neighbors[indexes[0]].push(indexes[i]);
      neighbors[indexes[i]].push(indexes[0]);
    }
  }

  const seen = new Array<boolean>(cycles.length).fill(false);
  const groups: Cycle[][] = [];
  for (let start = 0; start < cycles.length; start++) {
    if (seen[start]) continue;
    const group: Cycle[] = [];
    const stack = [start];
    seen[start] = true;
    while (stack.length > 0) {
      const index = stack.pop();
      if (index === undefined) break;
      group.push(cycles[index]);
      for (const next of neighbors[index]) {
        if (seen[next]) continue;
        seen[next] = true;
        stack.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

// Among the disjoint packs, keep the one that swaps the most people.
// A tie goes to the pack that sorts first by cycle, then by listing id.
function packGroup(cycles: readonly Cycle[]): Cycle[] {
  const ordered = [...cycles].sort(compareCycles);
  const used = new Set<number>();
  const chosen: Cycle[] = [];
  let bestScore = -1;
  let best: Cycle[] = [];

  function remaining(from: number): number {
    const free = new Set<number>();
    for (let i = from; i < ordered.length; i++) {
      const ids = ordered[i].listingIds;
      if (ids.some((id) => used.has(id))) continue;
      for (const id of ids) free.add(id);
    }
    return free.size;
  }

  function search(index: number, score: number): void {
    if (score + remaining(index) < bestScore) return;
    if (index === ordered.length) {
      if (score > bestScore || (score === bestScore && comparePacks(chosen, best) < 0)) {
        bestScore = score;
        best = chosen.slice();
      }
      return;
    }

    search(index + 1, score);

    const cycle = ordered[index];
    if (cycle.listingIds.some((id) => used.has(id))) return;
    for (const id of cycle.listingIds) used.add(id);
    chosen.push(cycle);
    search(index + 1, score + cycle.listingIds.length);
    chosen.pop();
    for (const id of cycle.listingIds) used.delete(id);
  }

  search(0, 0);
  return best;
}

export function chooseSwaps(listings: readonly MatchListing[]): Cycle[] {
  const cycles = findCycles(listings);
  if (cycles.length === 0) return [];
  const chosen: Cycle[] = [];
  for (const group of conflictGroups(cycles)) {
    chosen.push(...packGroup(group));
  }
  return chosen.sort(compareCycles);
}
