import { usePresets } from "../state/jobs";

type Props = { value: string; onPick: (preset: string) => void };

export default function PresetPick({ value, onPick }: Props) {
  const presets = usePresets();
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
