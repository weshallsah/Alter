import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TxPreview } from "./tx-preview";

/** Dev only: every transaction state with a fake wallet, for review and screenshots. */
export default function TxPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense>
      <TxPreview />
    </Suspense>
  );
}
