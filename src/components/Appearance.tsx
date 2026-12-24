import { type CSSProperties, useEffect, useReducer } from "react";
import type { EditorAppearance } from "../api/bindings/EditorAppearance";
import { DEFAULT_SETTINGS } from "../state/settings";
import Action from "./Action";

const FONTS = {
  alegreya: "Alegreya",
  atkinson: "Atkinson Hyperlegible",
  georgia: "Georgia",
  consolas: "Consolas",
};
const COLOURS = [
  ["text", "Text", "--ink"],
  ["background", "Background", "--parchment"],
  ["accent", "Accent", "--oxblood"],
] as const;
const NONE: EditorAppearance = {
  text: null,
  background: null,
  accent: null,
  font: null,
  size: null,
};
const DEFAULT_SIZE = 17;

export function appearanceStyle(editor: EditorAppearance): CSSProperties {
  const values = {
    "--editor-text": editor.text,
    "--editor-background": editor.background,
    "--editor-accent": editor.accent,
    "--editor-font": editor.font && `var(--font-editor-${editor.font})`,
    "--editor-size": editor.size && `${editor.size}px`,
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value)) as CSSProperties;
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

type Props = {
  editor: EditorAppearance;
  theme: string;
  onChange: (editor: EditorAppearance) => void;
};

export default function Appearance({ editor, theme, onChange }: Props) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(redraw, [theme]);

  return (
    <fieldset className="at-appearance">
      <legend className="at-group-label">Editor appearance, for every entry</legend>
      {COLOURS.map(([key, label, fallback]) => (
        <label key={key} className="at-check-label">
          <input
            type="color"
            className="at-colour"
            value={editor[key] ?? token(fallback)}
            onChange={(e) => onChange({ ...editor, [key]: e.currentTarget.value })}
          />
          {label}
        </label>
      ))}
      <label className="at-check-label">
        Font
        <select
          className="at-select"
          value={editor.font ?? "alegreya"}
          onChange={(e) => onChange({ ...editor, font: e.currentTarget.value })}
        >
          {Object.entries(FONTS).map(([id, name]) => (
            <option key={id} value={id}>
              {id === "alegreya" && theme !== DEFAULT_SETTINGS.theme ? "Theme default" : name}
            </option>
          ))}
        </select>
      </label>
      <label className="at-check-label">
        Size
        <select
          className="at-select"
          value={editor.size ?? DEFAULT_SIZE}
          onChange={(e) => onChange({ ...editor, size: Number(e.currentTarget.value) })}
        >
          {Array.from({ length: 17 }, (_, i) => (
            <option key={i} value={i + 12}>
              {i + 12}
            </option>
          ))}
        </select>
      </label>
      <Action icon="reset" onClick={() => onChange(NONE)}>
        Reset Appearance
      </Action>
    </fieldset>
  );
}
