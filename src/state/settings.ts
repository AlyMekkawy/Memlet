import type { Settings } from "../api/bindings/Settings";

export const DEFAULT_SETTINGS: Settings = {
  recent: [],
  defaultFolder: null,
  reflections: true,
  collapsedGroups: [],
  editor: { text: null, background: null, accent: null, font: null, size: null },
  shortcuts: {},
};
