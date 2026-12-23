export const DEFAULTS = {
  Home: "Ctrl+1",
  Journal: "Ctrl+J",
  Entities: "Ctrl+E",
  Sessions: "Ctrl+Shift+J",
  Settings: "Ctrl+,",
  Map: "Ctrl+M",
  Search: "Ctrl+K",
  Import: "Ctrl+Shift+I",
  Recovery: "Ctrl+Shift+R",
};
export type ShortcutPage = keyof typeof DEFAULTS;
export type Shortcuts = Record<ShortcutPage, string | null>;
type Saved = { [page in string]?: string | null };

export const LATER: ShortcutPage[] = ["Map", "Search", "Import", "Recovery"];
export const NEW = "Ctrl+N";
export const BACK = "Alt+Left";

const KEPT = [
  NEW,
  ...["A", "B", "C", "I", "U", "V", "X", "Y", "Z", "/", "[", "]"].map((key) => `Ctrl+${key}`),
  ...["K", "V", "Z", "[", "]", "\\"].map((key) => `Ctrl+Shift+${key}`),
  ...["Alt+A", "Alt+U", "Alt+F4", "Alt+Shift+A"],
];
const SIGNS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

export const shortcutsOf = (saved: Saved): Shortcuts => ({ ...DEFAULTS, ...saved });

function nameOf({ code, key }: KeyboardEvent) {
  const fixed = /^(?:Digit(\d)|(F(?:[1-9]|1[0-2])))$/.exec(code);
  if (fixed) return fixed[1] ?? fixed[2];
  const typed = key.toUpperCase();
  if (/^[A-Z]$/.test(typed) || Object.values(SIGNS).includes(typed)) return typed;
  const letter = /^Key([A-Z])$/.exec(code)?.[1];
  if (letter) return /^[ -~]$/.test(key) ? undefined : letter;
  return SIGNS[code];
}

export function comboOf(e: KeyboardEvent) {
  const name = nameOf(e);
  if (!name || e.getModifierState("AltGraph")) return null;
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", name].filter(Boolean).join("+");
}

export function problemWith(combo: string, page: ShortcutPage, now: Shortcuts) {
  if (combo.startsWith("Ctrl+Alt+")) return "Ctrl and Alt together type symbols on some keyboards. Use one of them.";
  if (!/^(Ctrl|Alt)\+|^(Shift\+)?F\d+$/.test(combo)) return "Use Ctrl or Alt together with a key, or F1 to F12.";
  if (KEPT.includes(combo)) return `${combo} already has a use while writing or in the app.`;
  const other = (Object.keys(DEFAULTS) as ShortcutPage[]).find((p) => p !== page && now[p] === combo);
  return other ? `${combo} is already used by ${other}.` : "";
}
