const MOUTHS = [
  "M4.9 11.6c1-2.6 5.2-2.6 6.2 0",
  "M5.2 11.1c1.2-1.2 4.4-1.2 5.6 0",
  "M5.3 10.6h5.4",
  "M5.2 10.1c1.2 1.3 4.4 1.3 5.6 0",
  "M4.7 9.5c.8 3.3 5.8 3.3 6.6 0z",
];

const Face = ({ mood }: { mood: number }) => (
  <svg viewBox="0 0 16 16" className="at-face" aria-hidden="true">
    <path d={`M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 6v1M10.2 6v1${MOUTHS[mood - 1]}`} />
  </svg>
);

export function MoodFace({ mood }: { mood: number | null }) {
  if (!mood) return null;
  return (
    <span className="at-rowmood" role="img" aria-label={`Mood ${mood} of 5`}>
      <Face mood={mood} />
    </span>
  );
}

type Props = {
  label: string;
  value: number | null;
  onChange: (mood: number | null) => void;
};

export function MoodPicker({ label, value, onChange }: Props) {
  return (
    <div className="at-moods" role="group" aria-label={label}>
      <span className="at-group-label">{label}</span>
      {MOUTHS.map((_, i) => (
        <button
          key={i}
          type="button"
          className="at-mood"
          aria-label={`Mood ${i + 1} of 5`}
          aria-pressed={value === i + 1}
          onClick={() => onChange(value === i + 1 ? null : i + 1)}
        >
          <Face mood={i + 1} />
        </button>
      ))}
    </div>
  );
}
