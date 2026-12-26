import { useEffect, useState } from "react";
import type { Preset } from "../api/bindings/Preset";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import { listPresets } from "../api/ai";
import { messageOf } from "../api/campaign";
import Action from "./Action";
import Status from "./Status";

const MOST = 4000;
const NEARLY = 3800;

type Props = { settings: Settings; onSettings: (patch: SettingsPatch) => void };

export default function Instructions({ settings, onSettings }: Props) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [picked, setPicked] = useState(0);
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [doubt, setDoubt] = useState(false);
  const preset = presets[picked];
  const saved = preset && (settings.instructions[preset.id] ?? preset.instructions);

  const text = typed ?? saved;

  useEffect(() => {
    if (settings.advanced) listPresets().then(setPresets, (e) => setProblem(messageOf(e)));
  }, [settings.advanced]);

  function keep(text: string) {
    onSettings({ instructions: { ...settings.instructions, [preset.id]: text.trim() ? text : preset.instructions } });
    setTyped(null);
    setDoubt(false);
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
                  setDoubt(false);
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
            {doubt ? (
              <>
                <span className="at-meta">This replaces your own instructions.</span>
                <Action key="keep" icon="close" worded autoFocus onClick={() => setDoubt(false)}>
                  Keep Mine
                </Action>
                <Action key="replace" icon="reset" worded onClick={() => keep(preset.instructions)}>
                  Replace My Text
                </Action>
              </>
            ) : (
              <Action key="restore" icon="reset" worded disabled={text === preset.instructions} onClick={() => setDoubt(true)}>
                Restore Default
              </Action>
            )}
          </div>
          <label className="at-group-label at-noteline">
            Full instructions
            <textarea
              className="at-field at-lines"
              rows={6}
              maxLength={MOST}
              value={text}
              onChange={(e) => setTyped(e.currentTarget.value)}
              onBlur={() => {
                if (typed !== null && typed !== saved) keep(typed);
              }}
            />
          </label>
          {text?.trim() === "" && <p className="at-meta app-status">Left empty, this goes back to the default text.</p>}
          {text && text.length > NEARLY && (
            <p className="at-meta app-status">{`${text.length.toLocaleString("en-US")} of ${MOST.toLocaleString("en-US")} characters`}</p>
          )}
          <p className="at-meta">Your own instructions are used only while Advanced is on.</p>
        </>
      )}
    </>
  );
}
