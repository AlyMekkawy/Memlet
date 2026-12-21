import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import App from "./App";

test("cover shows the name Memlet and three inert main tabs", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Memlet" })).toBeTruthy();
  const tabs = screen.getAllByRole("button");
  expect(tabs.map((t) => t.textContent)).toEqual(["Home", "Journal", "Entities"]);
  tabs.forEach((t) => expect(t.className).toBe("at-tab-main"));
});
