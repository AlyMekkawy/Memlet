import { usePresets } from "../state/jobs";
import Status from "./Status";

type Props = { value: string; onPick: (preset: string) => void };

export default function PresetPick({ value, onPick }: Props) {
  const { presets, error } = usePresets();
  if (error) return <Status text={error} />;
  return (
    <label className="at-check-label">
      AI notes
      <select className="at-select" value={value} onChange={(e) => onPick(e.currentTarget.value)}>
        {presets.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
