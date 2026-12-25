import { useEffect, useState } from "react";
import type { Preset } from "../api/bindings/Preset";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { listPresets } from "../api/ai";
import { messageOf } from "../api/campaign";
import Action from "./Action";
import Status from "./Status";

type Props = { settings: Settings; onSettings: (patch: SettingsPatch) => void };

export default function Instructions({ settings, onSettings }: Props) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [picked, setPicked] = useState(0);
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const preset = presets[picked];
  const saved = preset && (settings.instructions[preset.id] ?? preset.instructions);

  useEffect(() => {
    if (settings.advanced) listPresets().then(setPresets, (e) => setProblem(messageOf(e)));
  }, [settings.advanced]);

  function keep(text: string) {
    onSettings({ instructions: { ...settings.instructions, [preset.id]: text.trim() ? text : preset.instructions } });
    setTyped(null);
  }

  return (
    <>
      <label className="at-check-label app-actions">
        <input
          type="checkbox"
          className="at-check"
          checked={settings.advanced}
          onChange={(e) => onSettings({ advanced: e.currentTarget.checked })}
        />
        Advanced: edit the instructions for the AI notes
      </label>
      {problem && <Status text={problem} />}
      {settings.advanced && preset && (
        <>
          <div className="app-actions">
            <label className="at-check-label">
              Instructions of
              <select
                className="at-select"
                value={picked}
                onChange={(e) => {
                  setTyped(null);
                  setPicked(Number(e.currentTarget.value));
                }}
              >
                {presets.map(({ id, name }, n) => (
                  <option key={id} value={n}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <Action icon="reset" worded disabled={(typed ?? saved) === preset.instructions} onClick={() => keep(preset.instructions)}>
              Restore Default
            </Action>
          </div>
          <label className="at-group-label at-noteline">
            Full instructions
            <textarea
              className="at-field at-lines"
              rows={6}
              maxLength={4000}
              value={typed ?? saved}
              onChange={(e) => setTyped(e.currentTarget.value)}
              onBlur={() => {
                if (typed !== null && typed !== saved) keep(typed);
              }}
            />
          </label>
          <p className="at-meta">Your own instructions are used only while Advanced is on.</p>
        </>
      )}
    </>
  );
}
