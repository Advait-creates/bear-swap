import type { SwapMember, SwapRecord } from "@/lib/types";

// Two people trade seats. Three people rotate, and the last step comes back
// to the person who started the cycle.
function swapChain(members: SwapMember[]): string {
  const names = members.map((member) => member.displayName);
  if (names.length === 2) return `${names[0]} <-> ${names[1]}`;
  if (names.length === 0) return "";
  return `${names.join(" -> ")} -> ${names[0]}`;
}

function nextHave(members: SwapMember[], index: number): string {
  const next = members[(index + 1) % members.length];
  return next?.have ?? "";
}

function SwapCard({ swap }: { swap: SwapRecord }) {
  const mutual = swap.members.length === 2;
  const title = mutual ? "Mutual swap" : "Rotation";
  const chain = swapChain(swap.members);

  return (
    <article className="rounded-md bg-panel px-4 py-3" aria-label={`${title}: ${chain}`}>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-2 font-mono text-sm leading-6 break-words">{chain}</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 leading-7">
        {swap.members.map((member, index) => (
          <li key={member.listingId}>
            {member.displayName} has {member.have} and would take {nextHave(swap.members, index)}.
          </li>
        ))}
      </ul>
    </article>
  );
}

export function SwapCards({ swaps }: { swaps: SwapRecord[] }) {
  if (swaps.length === 0) {
    return <p className="mt-4 leading-7 text-muted">No proposed swaps yet.</p>;
  }

  return (
    <ul className="mt-4 grid gap-4">
      {swaps.map((swap) => (
        <li key={swap.id}>
          <SwapCard swap={swap} />
        </li>
      ))}
    </ul>
  );
}
