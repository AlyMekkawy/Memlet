import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "./api/entries";
import Crash from "./components/Crash";
import { EntryBuffer, flushAll, saveThenClose } from "./state/autosave";

vi.mock("./api/entries", () => ({
  saveEntry: vi.fn(),
  closeWindow: vi.fn(async () => null),
  closePopouts: vi.fn(async () => null),
  closeHeard: vi.fn(async () => null),
  closeRefused: vi.fn(async () => null),
  poppedOut: vi.fn(() => null),
}));

const m = vi.mocked(api);
const hooks = { onConflict: vi.fn(), onStale: vi.fn(), onBlocked: vi.fn(), onSaved: vi.fn() };
const full = { code: "IO", message: "The disk is full." };
const onReload = vi.fn();

function Page() {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    const buffer = new EntryBuffer("e1", hooks);
    buffer.edit({ text: "typed before the crash" });
    return () => buffer.close();
  }, []);
  if (broken) throw new TypeError("x is undefined");
  return <button onClick={() => setBroken(true)}>Break</button>;
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

async function crash() {
  render(
    <Crash onReload={onReload}>
      <Page />
    </Crash>,
  );
  await press("Break");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  m.saveEntry.mockResolvedValue({ revision: 1, changed: true, conflictCopy: null });
});

afterEach(async () => {
  cleanup();
  m.saveEntry.mockResolvedValue({ revision: 1, changed: true, conflictCopy: null });
  await flushAll();
  vi.restoreAllMocks();
});

test("SYS-02 a crash shows a message instead of an empty window, and Reload keeps what was typed", async () => {
  let finish: () => void = () => undefined;
  m.saveEntry.mockImplementation(
    () => new Promise((resolve) => (finish = () => resolve({ revision: 1, changed: true, conflictCopy: null }))),
  );
  await crash();
  expect(screen.getByRole("heading", { name: "Something Went Wrong" })).toBeTruthy();
  expect(screen.queryByText(/x is undefined/)).toBeNull();

  await press("Reload");
  expect(m.saveEntry).toHaveBeenCalledExactlyOnceWith("e1", { text: "typed before the crash" }, 0);
  expect(onReload).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onReload).toHaveBeenCalledOnce();
});

test("SYS-02 a crash page doesn't reload over text that can't be saved", async () => {
  m.saveEntry.mockRejectedValue(full);
  await crash();
  await press("Reload");
  expect(onReload).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe(
    "Your last changes couldn't be saved, so nothing was reloaded. The disk is full.",
  );

  m.saveEntry.mockResolvedValue({ revision: 1, changed: true, conflictCopy: null });
  await press("Reload");
  expect(m.saveEntry).toHaveBeenLastCalledWith("e1", { text: "typed before the crash" }, 0);
  expect(onReload).toHaveBeenCalledOnce();
});

test("SYS-02 a crash page can reload without saving, after saying what is lost", async () => {
  m.saveEntry.mockRejectedValue(full);
  await crash();
  await press("Reload");
  await press("Reload Without Saving");
  expect(onReload).toHaveBeenCalledOnce();
});

test("ENTRY-10 a window with a crash page still saves and closes", async () => {
  await crash();
  await act(() => saveThenClose(api.closePopouts));
  expect(m.saveEntry).toHaveBeenCalledOnce();
  expect(m.closeWindow).toHaveBeenCalledOnce();
});

test("ENTRY-10 a crash page that can't save offers to close anyway", async () => {
  m.saveEntry.mockRejectedValue(full);
  await crash();
  await act(() => saveThenClose(api.closePopouts));
  expect(m.closeWindow).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe("Not saved. The disk is full.");

  m.closePopouts.mockRejectedValueOnce({ code: "IO", message: "Another window can't save." });
  await press("Close Without Saving");
  expect(m.closeWindow).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toBe("Another window can't save.");
  await press("Close Without Saving");
  expect(m.closeWindow).toHaveBeenCalledOnce();

  m.poppedOut.mockReturnValue("e1");
  m.closePopouts.mockClear();
  await press("Close Without Saving");
  expect(m.closePopouts).not.toHaveBeenCalled();
  expect(m.closeWindow).toHaveBeenCalledTimes(2);
});
