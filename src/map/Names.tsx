import { useState } from "react";
import type { MapSummary } from "../api/bindings/MapSummary";
import { messageOf } from "../api/campaign";

type Props = {
  map: MapSummary | undefined;
  maps: MapSummary[];
  onShow: (id: string) => void;
  onBlank: () => void;
  rename: (id: string, name: string) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  onClose?: () => void;
};

export default function Names({ map, maps, onShow, onBlank, rename, remove, onClose }: Props) {
  const [name, setName] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState("");
  async function run(work: () => Promise<unknown>) {
    try {
      await work();
      onClose?.();
    } catch (e) {
      setProblem(messageOf(e));
    }
  }
  return (
    <div className="map-names">
      <div className="map-maps" role="group" aria-label="Maps">
        {maps.map((m) => (
          <button
            key={m.id}
            type="button"
            className="map-choice"
            title={m.name}
            aria-current={m.id === map?.id}
            onClick={() => {
              onClose?.();
              if (m.id !== map?.id) onShow(m.id);
            }}
          >
            <span>{m.name}</span>
          </button>
        ))}
      </div>
      {!map ? (
        <div className="map-small">This map is added to the list when you draw on it.</div>
      ) : name !== null ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => rename(map.id, name));
          }}
        >
          <input
            className="map-input"
            aria-label="Map name"
            autoComplete="off"
            autoFocus
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <div className="map-buttons">
            <button type="submit" className="map-btn map-btn-on">
              Save name
            </button>
            <button type="button" className="map-btn" onClick={() => setName(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : removing ? (
        <div>
          <div>Remove this map? Recovery, on the Settings page, can bring back what you drew.</div>
          <div className="map-buttons">
            <button
              type="button"
              className="map-btn map-danger"
              onClick={() => {
                const next = maps.find((m) => m.id !== map.id);
                void run(async () => {
                  await remove(map.id);
                  if (next) onShow(next.id);
                  else onBlank();
                });
              }}
            >
              Remove
            </button>
            <button type="button" className="map-btn" autoFocus onClick={() => setRemoving(false)}>
              Keep
            </button>
          </div>
        </div>
      ) : (
        <div className="map-buttons">
          <button type="button" className="map-btn" onClick={() => setName(map.name)}>
            Rename…
          </button>
          <button type="button" className="map-btn map-danger" onClick={() => setRemoving(true)}>
            Remove…
          </button>
        </div>
      )}
      {problem && (
        <div className="map-small" role="alert">
          {problem}
        </div>
      )}
    </div>
  );
}
