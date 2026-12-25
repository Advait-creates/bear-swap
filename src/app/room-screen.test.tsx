import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { ListingRecord } from "@/lib/types";
import { RoomScreen } from "./room-screen";
import { writeStoredRoom } from "./room-storage";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const cedar = {
  name: "CS 61B discussions (Cedar)",
  joinCode: "CEDAR2",
  sections: [
    { id: 1, label: "101" },
    { id: 2, label: "102" },
  ],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function installFetch(handler: (url: string, init?: RequestInit) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => Promise.resolve(handler(String(url), init))),
  );
}

const maya: ListingRecord = {
  id: 7,
  displayName: "Maya Chen",
  have: "101",
  wants: ["102"],
  yours: true,
  contact: "maya@example.berkeley.edu",
};
const luis: ListingRecord = { id: 8, displayName: "Luis Ortega", have: "102", wants: ["101"], yours: false };

function enterOk() {
  return json(200, { room: { ...cedar, id: 1, listings: [] } });
}

test("shows a validation error from the listing API", async () => {
  writeStoredRoom({ ...cedar, mine: [] });
  installFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/rooms/CEDAR2")) return enterOk();
    if (method === "GET" && url.endsWith("/listings")) return json(200, { listings: [] });
    if (method === "GET" && url.endsWith("/swaps")) return json(200, { swaps: [] });
    if (method === "POST" && url.endsWith("/listings")) {
      const body = JSON.parse(String(init?.body)) as { have: string; wants: string[] };
      if (body.wants.includes(body.have)) {
        return json(400, { error: "You already have that section, so it can't be one you want." });
      }
      return json(400, { error: "Name at least one section you would take." });
    }
    throw new Error(`${method} ${url}`);
  });

  render(<RoomScreen code="CEDAR2" />);
  expect(await screen.findByRole("heading", { level: 1, name: cedar.name })).toBeDefined();

  fireEvent.change(screen.getByLabelText("Name to show"), { target: { value: "Maya Chen" } });
  fireEvent.change(screen.getByLabelText("Berkeley email or Discord handle"), {
    target: { value: "maya@example.berkeley.edu" },
  });
  fireEvent.change(screen.getByLabelText("Section you have"), { target: { value: "101" } });
  fireEvent.click(screen.getByRole("button", { name: "Post listing" }));

  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toBe("Name at least one section you would take.");
  });

  fireEvent.click(screen.getByLabelText("101"));
  fireEvent.click(screen.getByRole("button", { name: "Post listing" }));

  await waitFor(() => {
    expect(screen.getByRole("alert").textContent).toBe(
      "You already have that section, so it can't be one you want.",
    );
  });
});

test("lets you edit and withdraw only your own listing", async () => {
  writeStoredRoom({ ...cedar, mine: [maya.id] });
  let open = true;
  installFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/rooms/CEDAR2")) return enterOk();
    if (method === "GET" && url.endsWith("/listings")) {
      return json(200, { listings: open ? [maya, luis] : [luis] });
    }
    if (method === "GET" && url.endsWith("/swaps")) return json(200, { swaps: [] });
    if (method === "POST" && url.endsWith("/withdraw")) {
      open = false;
      return json(200, { withdrawn: true, id: maya.id });
    }
    throw new Error(`${method} ${url}`);
  });

  render(<RoomScreen code="CEDAR2" />);
  expect(await screen.findByRole("button", { name: "Edit Maya Chen" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Withdraw Maya Chen" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Edit Luis Ortega" })).toBeNull();
  expect(screen.getByText("Your listing")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Edit Maya Chen" }));
  expect(screen.getByRole("heading", { name: "Edit your listing" })).toBeDefined();
  expect((screen.getByLabelText("Name to show") as HTMLInputElement).value).toBe("Maya Chen");
  expect((screen.getByLabelText("Section you have") as HTMLSelectElement).value).toBe("101");

  fireEvent.click(screen.getByRole("button", { name: "Withdraw Maya Chen" }));
  await waitFor(() => {
    expect(screen.queryByRole("heading", { name: "Maya Chen" })).toBeNull();
  });
  expect(screen.getByRole("heading", { name: "Luis Ortega" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Withdraw Maya Chen" })).toBeNull();
});

test("clears the form after a listing is posted", async () => {
  writeStoredRoom({ ...cedar, mine: [] });
  let posted: ListingRecord[] = [];
  installFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/rooms/CEDAR2")) return enterOk();
    if (method === "GET" && url.endsWith("/listings")) return json(200, { listings: posted });
    if (method === "GET" && url.endsWith("/swaps")) return json(200, { swaps: [] });
    if (method === "POST" && url.endsWith("/listings")) {
      const body = JSON.parse(String(init?.body)) as {
        displayName: string;
        contact: string;
        have: string;
        wants: string[];
      };
      posted = [
        {
          id: 9,
          displayName: body.displayName,
          have: body.have,
          wants: body.wants,
          yours: true,
          contact: body.contact,
        },
      ];
      return json(201, { listing: posted[0] });
    }
    throw new Error(`${method} ${url}`);
  });

  render(<RoomScreen code="CEDAR2" />);
  expect(await screen.findByRole("heading", { level: 1, name: cedar.name })).toBeDefined();

  fireEvent.change(screen.getByLabelText("Name to show"), { target: { value: "Riley Cho" } });
  fireEvent.change(screen.getByLabelText("Berkeley email or Discord handle"), {
    target: { value: "riley.cho@example.berkeley.edu" },
  });
  fireEvent.change(screen.getByLabelText("Section you have"), { target: { value: "101" } });
  fireEvent.click(screen.getByLabelText("102"));
  fireEvent.click(screen.getByRole("button", { name: "Post listing" }));

  expect(await screen.findByRole("heading", { name: "Riley Cho" })).toBeDefined();
  expect(screen.getByText("Your listing")).toBeDefined();
  expect((screen.getByLabelText("Name to show") as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText("Section you have") as HTMLSelectElement).value).toBe("");
  expect((screen.getByLabelText("102") as HTMLInputElement).checked).toBe(false);
});

test("find swaps renders the proposals the match route returns", async () => {
  writeStoredRoom({ ...cedar, mine: [] });
  installFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/rooms/CEDAR2")) return enterOk();
    if (method === "GET" && url.endsWith("/swaps")) return json(200, { swaps: [] });
    if (method === "GET" && url.endsWith("/listings")) return json(200, { listings: [] });
    if (method === "POST" && url.endsWith("/match")) {
      return json(200, {
        swaps: [
          {
            id: 1,
            status: "proposed",
            members: [
              { listingId: 4, displayName: "Dana", have: "201", decision: "pending", yours: false },
              { listingId: 5, displayName: "Evan", have: "202", decision: "pending", yours: false },
            ],
          },
        ],
      });
    }
    throw new Error(`${method} ${url}`);
  });

  render(<RoomScreen code="CEDAR2" />);
  expect(await screen.findByText("No proposed swaps yet.")).toBeDefined();
  expect(screen.getByText("No open listings yet. Post the section you have.")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Find swaps" }));
  expect(await screen.findByText("Dana <-> Evan")).toBeDefined();
  expect(screen.queryByText("No proposed swaps yet.")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm Dana <-> Evan" })).toBeNull();
});

test("confirms your swap and drops a committed listing from the open list", async () => {
  writeStoredRoom({ ...cedar, mine: [4] });
  const dana: ListingRecord = { id: 4, displayName: "Dana", have: "201", wants: ["202"], yours: true };
  const evan: ListingRecord = { id: 5, displayName: "Evan", have: "202", wants: ["201"], yours: false };
  let decided = false;
  installFetch((url, init) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/rooms/CEDAR2")) return enterOk();
    if (method === "GET" && url.endsWith("/listings")) {
      return json(200, { listings: decided ? [] : [dana, evan] });
    }
    if (method === "GET" && url.endsWith("/swaps")) {
      return json(200, {
        swaps: [
          {
            id: 1,
            status: decided ? "committed" : "proposed",
            members: [
              {
                listingId: 4,
                displayName: "Dana",
                have: "201",
                decision: decided ? "confirmed" : "pending",
                yours: true,
              },
              {
                listingId: 5,
                displayName: "Evan",
                have: "202",
                decision: decided ? "confirmed" : "pending",
                yours: true,
              },
            ],
          },
        ],
      });
    }
    if (method === "POST" && url.endsWith("/swaps/1/confirm")) {
      decided = true;
      return json(200, { swap: { id: 1, status: "committed" } });
    }
    throw new Error(`${method} ${url}`);
  });

  render(<RoomScreen code="CEDAR2" />);
  expect(await screen.findByRole("button", { name: "Confirm Dana <-> Evan" })).toBeDefined();
  expect(screen.getByText("Pending")).toBeDefined();
  expect(screen.getByRole("heading", { name: "Dana" })).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Confirm Dana <-> Evan" }));

  expect(await screen.findByText("Committed")).toBeDefined();
  const calls = vi.mocked(fetch).mock.calls.map((call) => {
    const [url, init] = call;
    return `${init?.method ?? "GET"} ${String(url)}`;
  });
  expect(calls).toContain("POST /api/rooms/CEDAR2/swaps/1/confirm");
  expect(screen.queryByRole("button", { name: "Confirm Dana <-> Evan" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Dana" })).toBeNull();
  expect(screen.getByText("No open listings yet. Post the section you have.")).toBeDefined();
});
