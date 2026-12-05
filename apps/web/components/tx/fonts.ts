import { Playfair_Display } from "next/font/google";

/** Serif for money until the shell's --font-serif lands; not preloaded, so it costs nothing once that exists. */
export const txSerif = Playfair_Display({ subsets: ["latin"], weight: ["400", "500"], variable: "--tx-playfair", preload: false });
