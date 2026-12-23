import { useEffect, useState } from "react";
import asleep from "../mascots/Living Book/paige-asleep.svg";
import happy from "../mascots/Living Book/paige-happy.svg";
import idle from "../mascots/Living Book/paige-idle.svg";
import searching from "../mascots/Living Book/paige-searching.svg";
import worried from "../mascots/Living Book/paige-worried.svg";

const ART = { asleep, happy, idle, searching, worried };
export const SLEEPY = 5 * 60_000;

export default function Paige({ mood = "idle" }: { mood?: "idle" | "happy" | "worried" | "searching" }) {
  const [sleeping, setSleeping] = useState(false);

  useEffect(() => {
    let timer = setTimeout(() => setSleeping(true), SLEEPY);
    const wake = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setSleeping(true), SLEEPY);
      setSleeping(false);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, []);

  return (
    <>
      <svg className="at-paige-ink" aria-hidden="true">
        <filter id="paige-ink" x="-3%" y="-3%" width="106%" height="106%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".05" numOctaves="2" seed="9" result="edges" />
          <feTurbulence type="fractalNoise" baseFrequency=".45" numOctaves="3" seed="4" result="grain" />
          <feDisplacementMap in="SourceGraphic" in2="edges" scale="2" xChannelSelector="R" yChannelSelector="G" result="art" />
          <feColorMatrix in="art" type="saturate" values=".8" />
          <feComponentTransfer result="colour">
            <feFuncR type="linear" slope=".85" intercept=".12" />
            <feFuncG type="linear" slope=".85" intercept=".06" />
            <feFuncB type="linear" slope=".8" intercept=".03" />
          </feComponentTransfer>
          <feColorMatrix in="art" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -.3 -.59 -.11 1.1 0" result="dark" />
          <feColorMatrix in="grain" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -.9 1.4" result="paper" />
          <feComposite in="colour" in2="dark" operator="in" />
          <feComposite in2="art" operator="in" />
          <feComposite in2="paper" operator="in" />
        </filter>
      </svg>
      <img
        className="at-paige"
        src={ART[sleeping && mood !== "worried" ? "asleep" : mood]}
        alt=""
        draggable={false}
      />
    </>
  );
}
