import { useMemo } from "react";
import type { Timing } from "../api/bindings/Timing";
import { clock, speakersOf } from "../state/jobs";
import { statsOf } from "../state/timeline";
import Avatar, { faceOf } from "./Avatar";

type Props = { text: string; timing: Timing | null; theme: string };

const length = (seconds: number) => clock(Math.round(seconds)).replace(/^0:0?(?=\d+:)/, "");
const pace = (words: number, seconds: number) => Math.round((words * 60) / Math.max(seconds, 1)).toLocaleString();

export default function Statistics({ text, timing, theme }: Props) {
  const { rough, speakers } = useMemo(() => statsOf(text, timing?.lines ?? []), [text, timing?.lines]);
  const people = useMemo(() => speakersOf(text), [text]);
  const sum = (of: "words" | "seconds" | "lines" | "over") => speakers.reduce((all, each) => all + each[of], 0);
  const spoken = sum("seconds");
  const rows = [
    ...speakers.map((each) => ({ ...each, part: ` (${Math.round((each.seconds / Math.max(spoken, 1)) * 100)}%)` })),
    {
      who: "",
      words: sum("words"),
      seconds: spoken,
      lines: sum("lines"),
      longest: Math.max(0, ...speakers.map(({ longest }) => longest)),
      over: sum("over"),
      part: "",
    },
  ];
  return (
    <div className="at-stats" role="region" aria-label="Statistics of this transcript" tabIndex={0}>
      <table aria-label="Statistics">
        <thead>
          <tr>
            {["Speaker", "Words", "Speaking", ...(rough ? ["Lines"] : ["Words a minute", "Lines", "Longest", "Talked over others"])].map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ who, words, seconds, lines, longest, over, part }) => (
            <tr key={who}>
              <th scope="row">
                {who && <Avatar face={faceOf(timing?.faces ?? {}, people, who)} theme={theme} />}
                {who || "Everyone"}
              </th>
              <td>{words.toLocaleString()}</td>
              <td>{`${length(seconds)}${part}`}</td>
              {!rough && <td>{pace(words, seconds)}</td>}
              <td>{lines.toLocaleString()}</td>
              {!rough && <td>{length(longest)}</td>}
              {!rough && <td>{over.toLocaleString()}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {rough && <p className="at-meta">Speaking times are estimated from the length of the text, because this transcript has no exact times.</p>}
    </div>
  );
}
