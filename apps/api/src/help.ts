/**
 * How to use the app, as fixed records the chat can cite. Each topic names the button
 * to press and where it is (`href`, an anchor on the dashboard), so an answer about
 * using the app points to the right place. The chat never presses anything itself.
 * Keep the button names here in step with the labels on screen.
 */
export interface HelpTopic {
  /** "help:<slug>". */
  ref: string;
  /** Shown on the link chip. */
  label: string;
  /** Where on the page the button is. */
  href: string;
  text: string;
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    ref: "help:fund",
    label: "Move funds",
    href: "#move-funds",
    text: "To fund the wallet: in the Wallet panel, under 'Move funds', type an amount of HBAR and press 'Deposit', then confirm. The HBAR moves from your owner account into the agent's wallet (the vault, a contract you own). 'Withdraw' sends HBAR back to your owner account at any time, even while the agent is paused. Each move is one Hedera transaction with a network fee of a fraction of a cent in HBAR.",
  },
  {
    ref: "help:limits",
    label: "Edit limits",
    href: "#limits",
    text: "To set limits: in the Wallet panel, under 'Your limits', open 'Edit limits (Charter)'. You set the most the agent may spend on one trade (above it, it must ask you), the daily spending limit, which tokens it may buy, which it must never buy, and the most price slippage it accepts. Press 'Save Charter' and confirm: each changed limit is written to the wallet contract on Hedera, so the contract itself enforces it.",
  },
  {
    ref: "help:habits",
    label: "Turn a habit on or off",
    href: "#habits",
    text: "Habits are the trading rules the agent follows (called cards inside the app). In the Habits panel, a habit found in your own trade history has an 'Arm this card' button; press it to let the agent follow it. A habit that is on can be paused with 'Pause' and turned on again with 'Re-arm'. Habits you taught in words are listed under 'Other cards'. The agent only trades when a habit that is on matches the market, and always inside your rules.",
  },
  {
    ref: "help:teach",
    label: "Teach a new habit",
    href: "#teach",
    text: "To teach a new habit: describe it in words, in the 'Teach a card' panel or here in the chat, for example 'When SAUCE falls 1% within 5 minutes, buy 1 HBAR of it'. Alter turns it into a habit and shows its numbers and anything it assumed. Nothing runs until you tick 'I have read this card' and press 'Confirm and arm'.",
  },
  {
    ref: "help:approve",
    label: "Answer an approval request",
    href: "#approvals",
    text: "When the agent wants to spend more than your per-trade limit, it asks you first. The request appears at the top of the page under 'Waiting for you', saying what it wants to buy, how much and why. Press 'Approve and sign' or 'Reject', then confirm. Approve signs the trade the agent prepared; Reject cancels it and nothing is bought. A request expires 30 minutes after it was made if you do not answer.",
  },
  {
    ref: "help:pause",
    label: "Pause or resume the agent",
    href: "#controls",
    text: "To pause the agent: in the Activity panel, under 'Controls', press 'Pause' and confirm. The wallet contract then rejects every agent trade until you press 'Resume'. Pausing does not move your money, and you can still take money out while paused.",
  },
  {
    ref: "help:revoke",
    label: "Revoke the agent",
    href: "#agent-key",
    text: "To revoke the agent: in the Wallet panel, under 'Agent key', press 'Revoke agent' and confirm. The wallet contract then refuses every trade from the agent; your money stays in the wallet and you can take it out. To let the agent trade again later, give its account back with 'Set agent…'. Use Pause instead if you only want a break.",
  },
  {
    ref: "help:notifications",
    label: "Notifications",
    href: "#top",
    text: "The 'Notifications' button at the top shows new approval requests, suggestions and refused trades, with a count of ones you have not seen. A small message also pops up when one arrives. Browser notifications are off until you turn them on in that list.",
  },
  {
    ref: "help:terms",
    label: "What the words mean",
    href: "#top",
    text: "HBAR is the currency of the Hedera network; every amount in Alter is in HBAR. The wallet (vault) is a contract you own that holds the agent's money; the agent can only trade from it inside your rules. A habit (card) is one trading rule. Rules (the Charter) are your limits. HashScan is a public website where anyone can check a Hedera transaction. The decision log (HCS) is a public, timestamped record of every decision the agent made. Testnet is Hedera's test network: its HBAR has no real value.",
  },
  {
    ref: "help:safety",
    label: "What the agent can and cannot do",
    href: "#wallet",
    text: "The agent can only buy the tokens you allow, only up to your per-trade limit and daily spending limit, and only while it is not paused and its access is not removed. The wallet contract checks these limits on every trade, so the agent cannot go around them. It cannot withdraw your money; withdrawals always go to your own owner account. Anything above the per-trade limit waits for your approval. The chat assistant cannot trade, change your rules or approve anything.",
  },
];
