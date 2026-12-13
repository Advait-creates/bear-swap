import type { SwapDecision, SwapMember, SwapRecord, SwapStatus } from "@/lib/types";

const primaryButton =
  "min-h-11 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

const secondaryButton =
  "min-h-11 rounded-md border border-stone-300 px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

export type SwapClick = "confirm" | "decline";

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

function statusLabel(status: SwapStatus): string {
  if (status === "committed") return "Committed";
  if (status === "declined") return "Declined";
  return "Pending";
}

function decisionLabel(decision: SwapDecision): string | null {
  if (decision === "confirmed") return "Confirmed";
  if (decision === "declined") return "Declined";
  return null;
}

function SwapCard({
  swap,
  busy,
  onConfirm,
  onDecline,
}: {
  swap: SwapRecord;
  busy: { id: number; action: SwapClick } | null;
  onConfirm: (swapId: number) => void;
  onDecline: (swapId: number) => void;
}) {
  const mutual = swap.members.length === 2;
  const title = mutual ? "Mutual swap" : "Rotation";
  const chain = swapChain(swap.members);
  const label = statusLabel(swap.status);
  const mine = swap.members.filter((member) => member.yours);
  const canDecide = swap.status === "proposed" && mine.some((member) => member.decision === "pending");
  const waiting =
    swap.status === "proposed" &&
    mine.length > 0 &&
    mine.every((member) => member.decision === "confirmed");
  const confirming = busy?.id === swap.id && busy.action === "confirm";
  const declining = busy?.id === swap.id && busy.action === "decline";

  return (
    <article className="rounded-md bg-panel px-4 py-3" aria-label={`${title}: ${chain} (${label})`}>
      <h3 className="text-base font-semibold">{title}</h3>
      <p className="mt-1 text-sm font-medium">{label}</p>
      <p className="mt-2 font-mono text-sm leading-6 break-words">{chain}</p>
      <ul className="mt-3 list-disc space-y-1 pl-5 leading-7">
        {swap.members.map((member, index) => {
          const decision = decisionLabel(member.decision);
          return (
            <li key={member.listingId}>
              <span>
                {member.displayName} has {member.have} and would take {nextHave(swap.members, index)}.
              </span>
              {decision ? <span className="text-muted"> {decision}</span> : null}
            </li>
          );
        })}
      </ul>
      {canDecide ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onConfirm(swap.id)}
            disabled={busy?.id === swap.id}
            aria-label={`${confirming ? "Confirming" : "Confirm"} ${chain}`}
            className={primaryButton}
          >
            {confirming ? "Confirming..." : "Confirm"}
          </button>
          <button
            type="button"
            onClick={() => onDecline(swap.id)}
            disabled={busy?.id === swap.id}
            aria-label={`${declining ? "Declining" : "Decline"} ${chain}`}
            className={secondaryButton}
          >
            {declining ? "Declining..." : "Decline"}
          </button>
        </div>
      ) : null}
      {waiting ? <p className="mt-3 leading-7">You confirmed. Waiting on the others.</p> : null}
    </article>
  );
}

export function SwapCards({
  swaps,
  busy = null,
  onConfirm,
  onDecline,
}: {
  swaps: SwapRecord[];
  busy?: { id: number; action: SwapClick } | null;
  onConfirm?: (swapId: number) => void;
  onDecline?: (swapId: number) => void;
}) {
  if (swaps.length === 0) {
    return <p className="mt-4 leading-7 text-muted">No proposed swaps yet.</p>;
  }

  return (
    <ul className="mt-4 grid gap-4">
      {swaps.map((swap) => (
        <li key={swap.id}>
          <SwapCard
            swap={swap}
            busy={busy}
            onConfirm={onConfirm ?? (() => undefined)}
            onDecline={onDecline ?? (() => undefined)}
          />
        </li>
      ))}
    </ul>
  );
}
