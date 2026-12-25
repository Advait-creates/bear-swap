import { RoomForms } from "./room-forms";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-10 sm:px-6 sm:py-16">
      <p className="text-sm font-medium text-accent">bear-swap</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-balance">
        Swap a discussion or lab section with people who want yours
      </h1>
      <p className="mt-4 text-lg leading-8 text-muted">
        When a UC Berkeley section is full, the usual fix is a chat thread: you
        have one time, you want another, and you hope someone answers. A
        two-person trade is easy to spot. A three-person rotation is not, and
        nothing stops two trades from claiming the same seat.
      </p>

      <section className="mt-12" aria-labelledby="matching-heading">
        <h2 id="matching-heading" className="text-lg font-semibold">
          How a match gets picked
        </h2>
        <p className="mt-3 leading-7 text-muted">
          Each listing is a directed edge from the section you have to a
          section you would take. The matcher looks for short cycles in that
          graph, then keeps a set that does not reuse a listing.
        </p>
        <ul className="mt-4 list-disc space-y-2 pl-5 leading-7">
          <li>
            A 2-cycle is a mutual swap: you want their section, they want
            yours.
          </li>
          <li>A 3-cycle is a rotation: A wants B, B wants C, and C wants A.</li>
          <li>
            Selection is disjoint. Once a listing is in a chosen cycle, it is
            not used again.
          </li>
        </ul>
        <pre className="mt-6 overflow-x-auto rounded-md bg-panel px-4 py-3 font-mono text-sm leading-6">
          {`Alice  disc 101 → 102
Bob    disc 102 → 103
Cara   disc 103 → 101`}
        </pre>
        <p className="mt-3 leading-7 text-muted">
          That graph is one rotation. All three move, and nobody is left
          holding two seats.
        </p>
      </section>

      <section className="mt-12" aria-labelledby="rooms-heading">
        <h2 id="rooms-heading" className="text-lg font-semibold">
          Course rooms
        </h2>
        <p className="mt-3 leading-7 text-muted">
          A room is one class. Name it, list the sections, and share the join
          code or the room link. Anyone with the link can open the same roster
          and post a listing. The Cedar demo room uses made-up CS 61B names.
        </p>
        <p className="mt-3 leading-7 text-muted">
          Joining a room sets a session cookie and opens it. From there you can
          post, edit, or withdraw the section you have. Asking the room for a match
          proposes a disjoint set of swaps and leaves those listings open. People in
          a swap confirm or decline it. It commits when everyone confirms, and a
          decline puts the listings back up for another match. Contact handles stay
          private until that commit, then only the people in the cycle see them.
          You can run this locally with no API keys and no account.
        </p>
        <RoomForms />
      </section>
    </main>
  );
}
