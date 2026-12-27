import { useEffect, useState } from "react";
import type { Part } from "../api/bindings/Part";
import type { Settings } from "../api/bindings/Settings";
import type { SettingsPatch } from "../api/bindings/SettingsPatch";
import type { TextModel } from "../api/bindings/TextModel";
import { downloadParts, jobNeeds, listModels, revealModels, stopDownload } from "../api/ai";
import { messageOf } from "../api/campaign";
import { doneOf, PARTS, sizeOf, useParts } from "../state/ai";
import Action from "./Action";
import Instructions from "./Instructions";
import Status from "./Status";

const BACKENDS = [
  ["auto", "Auto"],
  ["vulkan", "Vulkan"],
  ["cuda", "CUDA"],
  ["cpu", "CPU"],
] as const;

type Props = { settings: Settings; onSettings: (patch: SettingsPatch) => void };

export default function AiSettings({ settings, onSettings }: Props) {
  const { value: found, error } = useParts();
  const [problem, setProblem] = useState("");
  const [ollama, setOllama] = useState(false);
  const [models, setModels] = useState<TextModel[] | null>(null);
  const busy = found?.parts.some((part) => part.getting) ?? false;

  useEffect(() => {
    const look = async () => {
      if ((await jobNeeds(1)).includes("notes")) return;
      setOllama(true);
      setModels(await listModels());
    };
    look().catch((e: unknown) => setProblem(messageOf(e)));
  }, []);

  async function run(work: () => Promise<unknown>) {
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(messageOf(e));
    }
  }

  const ready = (kind: Part["kind"]) => found?.parts.some((part) => part.kind === kind && part.ready) ?? false;
  const why = !found
    ? ""
    : !found.nvidia
      ? "Best names can't be used on this computer because it has no detected NVIDIA card."
      : !ready("names")
        ? "Best names needs its own engine first. Download it below."
        : "";
  const cuda = !found?.nvidia
    ? ""
    : ready("cuda")
      ? "Auto uses CUDA, because its files are here."
      : settings.backend === "cuda"
        ? "The CUDA files must be downloaded before a recording can be transcribed. Download them below."
        : "Auto uses Vulkan. CUDA can be faster on some NVIDIA cards, and its files can be downloaded below.";

  const row = (part: Part) => {
    const [name, about] = PARTS[part.kind];
    return (
      <li key={part.kind} aria-label={name}>
        <span className="at-title">{name}</span>
        <p className="at-meta">{about}</p>
        {part.problem && <Status text={part.problem.message} />}
        {part.getting ? (
          <div className="app-actions">
            <progress className="at-progress" aria-label={`Downloading ${name}`} value={part.getting.done / part.getting.total} />
            <span className="at-meta">{doneOf(part.getting)}</span>
            <Action icon="close" worded onClick={() => void run(stopDownload)}>
              Stop
            </Action>
          </div>
        ) : part.ready ? (
          <p className="at-meta">Ready</p>
        ) : part.kind === "notes" && ollama ? (
          <p className="at-meta">Nothing to download. Memlet uses a text model from your Ollama.</p>
        ) : (
          <Action icon="import" worded disabled={busy} onClick={() => void run(() => downloadParts([part.kind]))}>
            {`Download (${sizeOf(part.size)})`}
          </Action>
        )}
      </li>
    );
  };

  const missing = settings.model !== "" && !models?.some(({ name }) => name === settings.model);
  const optional = (part: Part) => part.kind === "cuda" || part.kind === "names";
  const waiting = (part: Part) => !part.ready && !(part.kind === "notes" && ollama);
  const needed = found?.parts.filter((part) => !optional(part)) ?? [];
  const sorted = [...needed.filter(waiting), ...needed.filter((part) => !waiting(part))];

  return (
    <>
      {(problem || error) && <Status text={problem || error} />}
      {!found && !error && <p className="at-meta app-status">Looking for the AI files…</p>}
      {found && (
        <>
          <h4 className="app-form-title">Files for transcription</h4>
          <ul className="app-list at-files">{sorted.map(row)}</ul>
          <div className="app-actions">
            <span className="at-meta">Models are kept in {found.folder}</span>
            <Action icon="folder" worded onClick={() => void run(revealModels)}>
              Show Models Folder
            </Action>
          </div>
          <h4 className="app-form-title">Instructions for the AI notes</h4>
          <Instructions settings={settings} onSettings={onSettings} />
          {ollama && (
            <div className="app-actions">
              <label className="at-check-label">
                Text model
                <select className="at-select" value={settings.model} onChange={(e) => onSettings({ model: e.currentTarget.value })}>
                  <option value="">Automatic</option>
                  {missing && <option value={settings.model}>{models ? `${settings.model} (not found)` : settings.model}</option>}
                  {models?.map(({ name, size }) => (
                    <option key={name} value={name}>{`${name} (${sizeOf(size)})`}</option>
                  ))}
                </select>
              </label>
              <span className="at-meta">Writes the AI notes. Automatic uses the largest model under 9 GB in your Ollama.</span>
            </div>
          )}
          <h4 className="app-form-title">How recordings are read</h4>
          <p className="at-meta">Memlet picks the fastest way by itself. Change this only when a job is slow, fails, or gets many names wrong.</p>
          <div className="app-actions">
            <label className="at-check-label">
              Speech engine
              <select className="at-select" value={settings.engine} onChange={(e) => onSettings({ engine: e.currentTarget.value })}>
                <option value="builtin">Built-in</option>
                <option value="names" disabled={why !== ""}>
                  Best names
                </option>
              </select>
            </label>
            <span className="at-meta">{why || "Built-in works on every computer. Best names is better at the names in your campaign."}</span>
          </div>
          <div className="app-actions">
            <label className="at-check-label">
              Graphics backend
              <select
                className="at-select"
                value={settings.backend}
                disabled={settings.engine === "names"}
                onChange={(e) => onSettings({ backend: e.currentTarget.value })}
              >
                {BACKENDS.map(([id, name]) => (
                  <option key={id} value={id} disabled={id === "cuda" && !found.nvidia}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {settings.engine !== "names" && (
              <span className="at-meta">{cuda || "What does the work: your graphics card, or the processor (CPU), which is much slower."}</span>
            )}
          </div>
          {found.nvidia && <ul className="app-list at-files">{found.parts.filter(optional).map(row)}</ul>}
        </>
      )}
    </>
  );
}
