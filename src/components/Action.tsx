import { type ButtonHTMLAttributes, Children, createContext, type Ref, use } from "react";

const HEAD = "M2.7 6.8 3 1.6 5.9 4q2.1-.5 4.2 0L13 1.6l.3 5.2c2.2 3.4.2 7.4-5.3 7.4S.5 10.2 2.7 6.8z";
const SHEET = "M2.2 14V1.6L5.2 4h5.6l3-2.4V14z";
const ROW = (y: number) => `M1.4 ${y}l1.3 1.2h1.8l1.3-1.2v2.8a2.2 2.2 0 0 1-4.4 0zM8.4 ${y + 2.5}h6.2`;

const ART = {
  add: `${HEAD}M8 6.6v5M5.5 9.1h5`,
  back: "M5.5 4 1.5 8l4 4M1.5 8H7c4 0 3-4 7.5-3.5",
  calendar: `${SHEET}M2.2 7.2h11.6M5.3 10h.01M8 10h.01M10.7 10h.01`,
  close: `${HEAD}M6.2 7.3l3.6 3.6M9.8 7.3 6.2 10.9`,
  delete: "M3.6 6.4l.7 7.8h7.4l.7-7.8M2 6.4h12M4.6 6.4 4.8 2l2 1.8h2.4l2-1.8.2 4.4M6.7 9v2.8M9.3 9v2.8",
  edit: "M2 14l.8-3.4L9.6 3.8l2.6 2.6L5.4 13.2zM11.2 2.2 9.6 3.8M12.2 6.4c2.6-.6.4-3.4 2.3-5",
  folder: "M1.8 13.6V3h4l1.5 2h6.9v8.6zM5 11.4V7.8l1.6 1.2h2.8L11 7.8v3.6",
  import: "M4.6 8.4 2 6.4v7.8h12V6.4l-2.6 2M8 1.8v8.4M5.2 7.4 8 10.2l2.8-2.8",
  key: "M1.8 6.6 2 3l2 1.6q1.3-.3 2.6 0l2-1.6.2 3.6c1.2 2.5-.2 4.6-3.5 4.6S.6 9.1 1.8 6.6zM9.2 8h5.3v2.6M12 8v2",
  leave: "M8.5 14H2.2V1.6L4.8 4h3.7M6 9.5c2.5 0 2-1.5 4-1.5h4.5M11.7 5l3 3-3 3",
  list: `${ROW(2.4)}${ROW(8.6)}`,
  name: "M1.8 8.3 2 2.2l3 1.3h4.6L14.4 8.3 8.3 14.4zM5.3 6.7h.01",
  next: "M10.5 4l4 4-4 4M14.5 8H9C5 8 6 4 1.5 4.5",
  paw: "M8 8c2.2 0 4 2.1 4 3.9S10.5 14 8 13.5 4 13.7 4 11.9 5.8 8 8 8zM2.7 6.5v1.2M6 2.8v1.6M10 2.8v1.6M13.3 6.5v1.2",
  picture: `${SHEET}M2.6 12.2 6 8.6l2.6 2.6 1.7-1.5 3.1 2.6M10.5 7h.01`,
  reset: "M3.2 5.6a5.7 5.7 0 1 1-.8 4M2.8 1.8v3.9h3.9M6.4 8v.8M10 8v.8",
  save: `${HEAD}M5.5 9.2l1.8 1.8 3.3-3.5`,
  scan: "M2 5.6 2.2 1.4 4.6 3.3q1.7-.4 3.4 0l2.4-1.9.2 4.2c1.7 2.8.1 5.9-4.3 5.9S.3 8.4 2 5.6zM10.2 10.4l4 4",
  session: `${SHEET}M8 6.3v5M5.5 8.8h5`,
  star: "M8 1.8l1.9 4 4.3.6-3.1 3 .7 4.3L8 11.6l-3.8 2.1.7-4.3-3.1-3 4.3-.6z",
};

export const Ink = createContext(false);

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement>; icon: keyof typeof ART; worded?: boolean };

export default function Action({ icon, worded, className = "", children, ...rest }: Props) {
  const ink = use(Ink);
  const words = Children.toArray(children).join("");
  if (!ink) {
    return (
      <button type="button" {...rest} className={`at-textlink ${className}`.trim()}>
        {children}
      </button>
    );
  }
  return (
    <button
      type="button"
      title={worded ? undefined : (rest["aria-label"] ?? words)}
      aria-label={worded ? undefined : words}
      {...rest}
      className={`${worded ? "at-action at-worded" : "at-action"} ${className}`.trim()}
    >
      <svg viewBox="0 0 16 16" className="at-icon" aria-hidden="true">
        <path d={ART[icon]} />
      </svg>
      {worded && words}
    </button>
  );
}
