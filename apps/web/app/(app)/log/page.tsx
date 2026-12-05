import { redirect } from "next/navigation";

// The Log lives on as a panel in Activity.
export default function LogPage() {
  redirect("/activity");
}
