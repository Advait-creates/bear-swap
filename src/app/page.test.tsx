import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import Home from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

test("explains section swaps and disjoint cycles", () => {
  render(<Home />);

  expect(
    screen.getByRole("heading", {
      level: 1,
      name: "Swap a discussion or lab section with people who want yours",
    }),
  ).toBeDefined();

  expect(screen.getByText(/2-cycle is a mutual swap/i)).toBeDefined();
  expect(screen.getByText(/3-cycle is a rotation/i)).toBeDefined();
  expect(screen.getByText(/selection is disjoint/i)).toBeDefined();
  expect(screen.getByText(/asking the room for a match/i)).toBeDefined();
  expect(screen.getByText(/no api keys/i)).toBeDefined();
  expect(screen.getByRole("button", { name: "Create room" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Join room" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Open Cedar demo" })).toBeDefined();
});
