import { useEffect, useLayoutEffect } from "react";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { setZoom } from "../api/campaign";

export const ZOOMS = [90, 100, 110, 125, 150];
export const INKBLOT = "inkblot";
export const STUB = "stub";
export const THREADS = "threads";
export const THEMES = [
  ["book", "Living Book"],
  [INKBLOT, "Inkblot"],
  [STUB, "Stub"],
  [THREADS, "Loose Threads"],
] as const;

export const DEFAULT_SETTINGS: Settings = {
  recent: [],
  defaultFolder: null,
  reflections: true,
  zoom: 100,
  collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null },
  shortcuts: {},
  theme: "book",
  ai: false,
  recordings: {},
  engine: "builtin",
  backend: "auto",
  advanced: false,
  instructions: {},
  people: [],
  timeline: true,
  model: "",
};

export const isInk = (settings: Settings | null) => settings?.theme === INKBLOT;
export const isStub = (settings: Settings | null) => settings?.theme === STUB;
export const isThreads = (settings: Settings | null) => settings?.theme === THREADS;

export function useTheme(settings: Settings | null) {
  const theme = settings?.theme;
  useLayoutEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
  }, [theme]);
}

export const onto = (saved: Settings, { shortcuts, collapsedGroups, editor, instructions, ...rest }: SettingsPatch): SettingsPatch => ({
  ...rest,
  ...(shortcuts && { shortcuts: { ...saved.shortcuts, ...shortcuts } }),
  ...(instructions && { instructions: { ...saved.instructions, ...instructions } }),
  ...(collapsedGroups && { collapsedGroups: [...new Set([...saved.collapsedGroups, ...collapsedGroups])] }),
  ...(editor && {
    editor: {
      text: editor.text ?? saved.editor.text,
      background: editor.background ?? saved.editor.background,
      accent: editor.accent ?? saved.editor.accent,
      font: editor.font ?? saved.editor.font,
      size: editor.size ?? saved.editor.size,
    },
  }),
});

function zoomFor(key: string, now: number) {
  if (key === "0") return 100;
  if (key === "-") return Math.max(...ZOOMS.filter((zoom) => zoom < now), ZOOMS[0]);
  if (key === "+" || key === "=") return ZOOMS.find((zoom) => zoom > now) ?? now;
  return null;
}

export function useZoom(settings: Settings | null, onChange: (patch: SettingsPatch) => void) {
  const zoom = settings?.zoom ?? null;

  useEffect(() => {
    if (zoom && ZOOMS.includes(zoom)) void setZoom(zoom).catch(() => undefined);
  }, [zoom]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (zoom === null || !e.ctrlKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("[data-keys]")) return;
      const next = zoomFor(e.key, zoom);
      if (next === null) return;
      e.preventDefault();
      if (next !== zoom) onChange({ zoom: next });
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });
}
