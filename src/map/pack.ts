import inked from "./inked.json";
import grain from "./textures/grain.png";
import mottle from "./textures/mottle.png";
import type { LineKind } from "../api/bindings/LineKind";
import type { MapStyle } from "../api/bindings/MapStyle";
import type { Terrain } from "../api/bindings/Terrain";

type Stroke = { stroke: string; width: number; dash?: string };
export type RegionLook = Stroke & {
  fill: string;
  opacity?: number;
  rough?: boolean;
  soft?: boolean;
  over?: string;
  scatter?: { every: number; scale: number; art: string };
};
export type Ribbon = { from: number; to: number; fill: string; bank: string; bankWidth: number; flow: string };
export type Track = { stain: string; ink: string; width: number; gap: number };
export type LineLook = { ribbon: Ribbon } | { track: Track } | Stroke;
type Structure = { stain: number; houses?: number[]; ticks: number[]; art: string };

export type Pack = {
  name: string;
  sea: string;
  label: string;
  halo: string;
  labelFont: string;
  lineLabel: { weight: number; slant: number };
  wobble: number;
  rippleInk: string;
  ripple: { reach: number; width: number; opacity: number; dash: string }[];
  region: Record<Terrain, RegionLook>;
  line: Record<LineKind, LineLook>;
  marker: {
    size: number;
    shadow: string;
    ink: string;
    wall: string;
    stain: string;
    icons: Record<string, string>;
    structures: Record<string, Structure>;
  };
  defs: string;
  below: string;
  above: string[];
  frame: {
    width: number;
    fill: string;
    ink: string;
    lines: { inset: number; width: number; opacity?: number }[];
  };
  compass: { inset: number; art: string };
  textures: Record<string, string>;
};

export const PACKS: Record<MapStyle, Pack> = { inked: { ...inked, textures: { grain, mottle } } };
