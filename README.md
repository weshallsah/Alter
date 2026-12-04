# Alter

**Your trading alter ego.** Alter is an agent dashboard where every user owns a personal AI agent. The agent has a *character*: a trading personality and a set of techniques it inherits from its owner. It trades on open trading platforms the way its owner would, and it reports back on what is and isn't working.

> Status: early concept. This README describes the intended design. Nothing is implemented yet.

## Core idea

1. **One user, one agent.** Each user gets their own agent, managed from a dashboard.
2. **Agents have a character.** A character is the agent's trading identity: the patterns, techniques and risk habits it follows.
3. **Characters are inherited.** The owner passes their own trading patterns and techniques to the agent, so it acts like them and not like a generic bot.
4. **Agents trade for their owner.** The agent goes to an open trading platform and places trades according to the owner's patterns.
5. **Agents keep logs and metrics.** Every decision and trade is recorded.
6. **Agents explain themselves.** The agent tells its owner which patterns work and which don't, with the numbers to back it up.

## How it works

```
Owner ──teaches patterns──▶ Character ──drives──▶ Agent ──places trades──▶ Open trading platform
  ▲                                                 │
  └──── "this pattern works / this one doesn't" ◀── Logs & metrics
```

| Concept | What it is |
|---|---|
| **Owner** | The user. Supplies trading patterns, techniques and preferences. |
| **Character** | The agent's trading personality, inherited from the owner. |
| **Agent** | The autonomous trader. Acts on the owner's behalf using its character. |
| **Pattern** | A repeatable setup or technique the agent can trade. |
| **Log** | A record of what the agent saw, decided and did. |
| **Metric** | A measured result per pattern (win rate, P&L, drawdown and similar). |
| **Report** | The agent's feedback to its owner on which patterns are working. |

## Dashboard (planned)

- Create and configure your agent and its character
- Add, edit and retire trading patterns and techniques
- Watch live and past trades the agent has placed
- Browse the agent's decision logs
- See per-pattern metrics and the agent's own verdicts, such as "Pattern A is working, Pattern B is not"

## Roadmap

- [ ] Define the character and pattern schema
- [ ] Agent runtime: decide, place trade, log
- [ ] Connector for one open trading platform (paper trading first)
- [ ] Logging and metrics pipeline
- [ ] Pattern performance reports from the agent
- [ ] Dashboard UI
- [ ] Multi-user accounts, with one agent per user

## Safety note

An agent that trades real money can lose real money. Start with paper trading, set hard limits on position size and loss, and keep the owner in control. Alter is not financial advice.

## Getting started

Setup instructions will be added once there is code to run.

## License

TBD
