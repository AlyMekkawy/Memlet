import { expect, test } from "vitest";
import { comboOf, problemWith, shortcutsOf } from "./shortcuts";

const press = (code: string, mods = "", key = code) =>
  comboOf(
    new KeyboardEvent("keydown", {
      code,
      key,
      ctrlKey: mods.includes("c"),
      shiftKey: mods.includes("s"),
      altKey: mods.includes("a"),
      modifierAltGraph: mods.includes("g"),
    }),
  );

test("NAV-02 keys keep their Latin name when another language is typed", () => {
  expect(press("KeyJ", "c", "j")).toBe("Ctrl+J");
  expect(press("KeyJ", "cs", "ت")).toBe("Ctrl+Shift+J");
  expect(press("Digit1", "c", "&")).toBe("Ctrl+1");
  expect(press("Comma", "c", ",")).toBe("Ctrl+,");
  expect(press("F5")).toBe("F5");
  expect(press("KeyJ", "", "j")).toBe("J");
  for (const code of ["ControlLeft", "ShiftRight", "ArrowLeft", "Enter", "F13", ""]) expect(press(code, "c")).toBeNull();
  expect(press("KeyQ", "cag", "@")).toBeNull();
});

test("NAV-04 a key that is taken, kept for writing or too easy to type is refused with the reason", () => {
  const now = shortcutsOf({ Home: "F2", Sessions: null });
  expect(problemWith("Ctrl+J", "Home", now)).toBe("Ctrl+J is already used by Journal.");
  expect(problemWith("Ctrl+M", "Home", now)).toBe("Ctrl+M is already used by Map.");
  expect(problemWith("Ctrl+J", "Journal", now)).toBe("");
  expect(problemWith("Ctrl+1", "Journal", now)).toBe("");
  expect(problemWith("Ctrl+Shift+J", "Journal", now)).toBe("");
  for (const kept of ["Ctrl+N", "Ctrl+C", "Ctrl+B", "Ctrl+Shift+Z"]) {
    expect(problemWith(kept, "Home", now)).toBe(`${kept} already has a use while writing or in the app.`);
  }
  for (const plain of ["J", "Shift+J", "1"]) {
    expect(problemWith(plain, "Home", now)).toBe("Use Ctrl or Alt together with a key, or F1 to F12.");
  }
  expect(problemWith("Shift+F3", "Home", now)).toBe("");
  expect(problemWith("Ctrl+Alt+Q", "Home", now)).toBe("Ctrl and Alt together type symbols on some keyboards. Use one of them.");
});

test("NAV-02 on another Latin keyboard the letter you type counts, not where it sits", () => {
  expect(press("KeyN", "c", "b")).toBe("Ctrl+B");
  expect(press("KeyM", "c", ",")).toBe("Ctrl+,");
  expect(press("KeyQ", "c", "a")).toBe("Ctrl+A");
  expect(press("KeyB", "cs", "Z")).toBe("Ctrl+Shift+Z");
  expect(press("Semicolon", "c", "m")).toBe("Ctrl+M");
  expect(press("KeyM", "cs", "?")).toBeNull();
  expect(press("BracketLeft", "cs", "{")).toBe("Ctrl+Shift+[");
  expect(press("Digit6", "c", "-")).toBe("Ctrl+6");
});
