import type { SwapDecision, SwapMember, SwapRecord, SwapStatus } from "@/lib/types";

const primaryButton =
  "min-h-11 rounded-md bg-accent px-4 py-2 text-sm font-medium text-background focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

const secondaryButton =
  "min-h-11 rounded-md border border-line px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60";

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

function statusClass(status: SwapStatus): string {
  if (status === "committed") return "badge badge-committed";
  if (status === "declined") return "badge badge-declined";
  return "badge badge-pending";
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
  const contacts = swap.members.filter((member) => member.contact);

  return (
    <article className="rounded-md border border-line bg-panel px-4 py-3" aria-label={`${title}: ${chain} (${label})`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold">{title}</h3>
        <span className={statusClass(swap.status)}>{label}</span>
      </div>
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
      {swap.status === "committed" && contacts.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <h4 className="text-sm font-semibold">Contact the other people in this swap</h4>
          <ul className="mt-2 space-y-1 leading-7">
            {contacts.map((member) => (
              <li key={member.listingId}>
                {member.displayName}: {member.contact}
              </li>
            ))}
          </ul>
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm leading-6 text-muted">
            <li>Message everyone in this cycle and agree on a time to swap.</li>
            <li>Each person drops the section they have in CalCentral, then adds the section they are taking.</li>
            <li>Check that the new section shows on your schedule before you leave CalCentral.</li>
          </ol>
        </div>
      ) : null}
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
