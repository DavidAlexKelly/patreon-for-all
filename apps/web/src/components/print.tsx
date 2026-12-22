import { useId } from "react";
import type { Motif } from "@app/shared/types";

/**
 * Placeholder artwork, drawn like a three-ink print: flat shapes, a dot screen
 * and inks that overlap slightly out of line. The seed picks the arrangement.
 */

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

const PINK = "#ff7a9e", YELLOW = "#ffd042", BLUE = "#2b3fb8";

const shapes: Record<Motif, { solid: string; cut?: string }> = {
  bird: {
    solid: "M96 214c4-70 44-112 108-116 14-34 66-40 84-4l34 10-32 14c0 66-38 108-104 108-34 0-56 4-76 14l-70 36 10-40zM196 226l-6 44h10l8-44zM232 220l0 50h10l4-52z",
    cut: "M262 96a7 7 0 1 0 .1 0zM150 180c30-26 60-34 92-26-18 34-52 44-92 26z",
  },
  pot: {
    solid: "M158 70h84c4 0 6 6 2 10-16 18-14 34 6 56 38 42 34 92-6 122-6 6-12 8-20 8h-48c-8 0-14-2-20-8-40-30-44-80-6-122 20-22 22-38 6-56-4-4-2-10 2-10z",
    cut: "M136 168q64 22 128 0v10q-64 22-128 0zM132 200q68 24 136 0v10q-68 24-136 0z",
  },
  bus: {
    solid: "M92 84q0-22 22-22h178q22 0 22 22v156h-18a26 26 0 0 1-52 0h-84a26 26 0 0 1-52 0H92z",
    cut: "M108 82h38v40h-38zM154 82h38v40h-38zM200 82h38v40h-38zM246 82h52v40h-52zM108 152h38v40h-38zM154 152h38v40h-38zM200 152h38v66h-38zM246 152h52v40h-52z",
  },
  chair: {
    solid: "M132 50h18v36h84V50h18v112h12v20h-6l12 88h-18l-12-88h-96l-12 88h-18l12-88h-6v-20h10zM150 104v18h84v-18zM150 140v20h84v-20z",
  },
  root: {
    solid: "M200 132c46-8 74 20 66 58-6 32-38 48-54 88-2 6-10 6-12 0-14-40-50-54-56-88-6-38 20-64 56-58zM196 134c-10-34-40-46-62-86 38 2 60 22 68 52 2-30 10-54 34-72 10 34 2 62-22 86 18-18 38-26 66-22-16 26-42 40-76 42z",
    cut: "M160 186q18 6 34 2v5q-18 5-32 1zM212 212q16 2 30-6l-2 6q-14 8-28 5z",
  },
  note: {
    solid: "M160 76l120-26v150a34 28 0 1 1-20-26V104l-80 18v112a34 28 0 1 1-20-26z",
  },
};

export function Print({ motif, seed, className, label }: { motif: Motif; seed: string; className?: string; label?: string }) {
  const id = useId();
  const r = rng(motif + seed);
  r();
  const paper = ["#edf0fc", "#fff3c9", "#ffe1e9"][Math.floor(r() * 3)];
  const sun = paper === "#fff3c9" ? PINK : paper === "#ffe1e9" ? YELLOW : r() > 0.5 ? PINK : YELLOW;
  const under = sun === PINK ? YELLOW : PINK;
  const sx = 90 + r() * 220, sy = 70 + r() * 120, sr = 70 + r() * 60;
  const tilt = (r() - 0.5) * 14, size = 0.86 + r() * 0.36, flip = r() > 0.5 && motif !== "note" ? -1 : 1;
  const horizon = 216 + r() * 40;
  const s = shapes[motif];
  const place = `translate(200 158) rotate(${tilt.toFixed(1)}) scale(${(size * flip).toFixed(2)} ${size.toFixed(2)}) translate(-200 -158)`;
  return (
    <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <pattern id={id} width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><circle cx="4.5" cy="4.5" r="2.5" fill={BLUE} /></pattern>
      </defs>
      <rect width="400" height="300" fill={paper} />
      <g style={{ mixBlendMode: "multiply" }}>
        <circle cx={sx} cy={sy} r={sr} fill={sun} />
        <rect y={horizon} width="400" height="100" fill={under} />
        <circle cx={400 - sx} cy={sy + 60} r={sr * 0.8} fill={`url(#${id})`} opacity="0.35" />
      </g>
      <g transform={place} fillRule="evenodd">
        <path d={s.solid} fill={under} transform="translate(-9 7)" style={{ mixBlendMode: "multiply" }} />
        <path d={s.solid} fill={BLUE} />
        {s.cut && <path d={s.cut} fill={paper} />}
      </g>
    </svg>
  );
}

const inks = [["#2b3fb8", "#fff"], ["#ff7a9e", "#141b4d"], ["#ffd042", "#141b4d"]];
export function Face({ name, size = 40 }: { name: string; size?: number }) {
  const [bg, fg] = inks[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 3];
  const letters = name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full font-display font-bold" style={{ width: size, height: size, background: bg, color: fg, fontSize: size * 0.4 }}>{letters}</span>
  );
}
export const CreatorFace = ({ motif, slug, size = 40 }: { motif: Motif; slug: string; size?: number }) => (
  <span aria-hidden className="block shrink-0 overflow-hidden rounded-full" style={{ width: size, height: size }}><Print motif={motif} seed={slug} className="size-full" /></span>
);
