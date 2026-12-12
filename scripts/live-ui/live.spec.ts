// LIVE end-to-end UI run against the docker stack on Base Sepolia. One throwaway wallet (in memory), funded by the deployer, swept back at the end.
import { test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { createCtx, SHOTS, type Ctx } from "./ctx";
import { Throwaway, txLog } from "./wallet";
import { signedOut } from "./steps/a-signedout";
import { connectAndDeploy } from "./steps/b-connect";
import { dashboard } from "./steps/c-dashboard";
import { charter } from "./steps/e-charter";
import { habits } from "./steps/f-habits";
import { approvals } from "./steps/g-approvals";
import { activity } from "./steps/h-activity";
import { chat } from "./steps/i-chat";
import { misc } from "./steps/j-misc";
import { mobile } from "./steps/k-mobile";

test.describe.configure({ mode: "serial" });
test.setTimeout(3_600_000);

test("live UI run", async ({ browser }) => {
  const w = new Throwaway();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const c: Ctx = createCtx(context, w);
  const only = (process.env.STAGES ?? "a,b,c,e,f,g,h,i,j,k").split(",");
  try {
    if (only.some((s) => s !== "a")) await w.fund(BigInt(process.env.FUND_WEI ?? "4000000000000000"));
    if (only.includes("a")) await signedOut(c);
    if (only.includes("b")) await connectAndDeploy(c);
    if (only.includes("c")) await dashboard(c);
    if (only.includes("e")) await charter(c);
    if (only.includes("f")) await habits(c);
    if (only.includes("g")) await approvals(c);
    if (only.includes("h")) await activity(c);
    if (only.includes("i")) await chat(c);
    if (only.includes("j")) await misc(c);
    if (only.includes("k")) { await mobile(c, false); await mobile(c, true); }
  } finally {
    try { await w.sweep(); } catch (e) { console.log("sweep failed", (e as Error).message); }
    writeFileSync(`${SHOTS}/txlog.json`, JSON.stringify(txLog, null, 1));
    c.save();
    await context.close();
  }
});
