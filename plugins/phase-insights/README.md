# phase-insights: a look back at the end of Ideation

> A first-party **AI-DLC plugin**. The stage-level learnings question asks about
> one correction at a time. This plugin looks across the whole phase, just
> before its final approval, and says what the corrections have in common.

## What the person sees

At the last Ideation stage (Approval & Handoff), before the approval question,
the message carries up to three insights about how the phase went. Each one says
what happened, why, what to change, and how the team will know it helped, and
each names at least two places in the record that show it. When nothing holds
up, one line says so.

If the look back finds a mistake in this phase's documents, such as an answer
recorded differently from what the person chose, that comes first, with an offer
to fix it.

When learnings are on, one question then asks which insights to keep for next
time. A kept insight becomes a rule in the space's `project.md` or `team.md`,
through the same tool the stage-level learnings use.

## How it works

| Part | What it does |
|---|---|
| `contributions/ideation/approval-handoff.md` | Adds Step 4b to Approval & Handoff, and the file `phase-insights-ideation.md` to what it produces |
| `tools/phase-insights-facts.ts` (command `phase-insights-facts`) | Reads the record and prints the facts: stages sent back and the person's words, the review verdict before each, findings open over several reviews, answers that changed or do not match the questions file, diaries that stopped, resumed or compacted chats, learnings already kept. It judges nothing |
| `memory/templates/phase-insights-ideation.md` | The headings of the insights file; a team can replace it |
| `sensors/aidlc-phase-insights-evidence.md` | Holds the approval question while the insights file is missing, a sent-back stage is not explained, an insight lacks one of its four parts, or a cited source does not exist |

The agent does the thinking; the tools only collect facts and check structure.
The sensor cannot tell whether an insight is wise, only that it is complete and
its sources are real. Like any blocking sensor, the person can go on past it,
and `/aidlc --sensors off` switches it off.

## Install

Build it with `bun scripts/package.ts`, then install
`dist/plugins/phase-insights/<harness>/` the way
[test-pro's README](../test-pro/README.md) shows for each tool, with the name
`phase-insights`.

## Test

```bash
bun <tools-dir>/aidlc-plugin-validate.ts plugins/phase-insights
bun test plugins/phase-insights/tests/plugin.test.ts
```
