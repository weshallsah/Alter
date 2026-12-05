import type { CSSProperties } from "react";
import { cx } from "@/lib/cx";

/** Natural pixel size of each drawing in public/art/{light,dark}. */
export const ART = {
  wallet: [223, 159],
  book: [506, 230],
  envelope: [409, 182],
  tablet: [479, 217],
  pool: [727, 223],
  key: [640, 542],
  pouch: [603, 640],
  ledger: [640, 327],
  seal: [640, 452],
  hourglass: [348, 640],
  scale: [640, 553],
  "envelope-empty": [640, 547],
  padlock: [513, 640],
  seismograph: [622, 640],
  telephone: [323, 640],
} as const;

export type ArtName = keyof typeof ART;

interface ArtProps {
  name: ArtName;
  /** Rendered width in px; height follows the drawing. */
  width?: number;
  /** Rendered height in px; width follows the drawing. Ignored when width is set. */
  height?: number;
  label?: string;
  className?: string;
  style?: CSSProperties;
  priority?: boolean;
}

export function Art({ name, width, height, label, className, style, priority }: ArtProps) {
  const [w, h] = ART[name];
  const size = width ? { width, height: (width * h) / w } : height ? { width: (height * w) / h, height } : { width: w, height: h };
  const loading = priority ? "eager" : "lazy";
  return (
    <span
      className={cx("art", className)}
      style={{ ...size, ...style }}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <img className="lt" src={`/art/light/${name}.png`} alt="" width={w} height={h} loading={loading} draggable={false} />
      <img className="dk" src={`/art/dark/${name}.png`} alt="" width={w} height={h} loading={loading} draggable={false} />
    </span>
  );
}
