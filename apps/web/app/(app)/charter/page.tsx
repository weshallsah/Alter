import type { Metadata } from "next";
import { Place } from "@/components/place";
import { CharterPlace } from "./charter-place";

export const metadata: Metadata = { title: "Charter · Alter" };

export default function CharterPage() {
  return (
    <Place title="Charter">
      <CharterPlace />
    </Place>
  );
}
