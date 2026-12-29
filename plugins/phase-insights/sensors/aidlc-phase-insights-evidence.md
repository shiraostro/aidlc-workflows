---
id: phase-insights-evidence
kind: deterministic
plugin: phase-insights
command: bun {{HARNESS_DIR}}/tools/aidlc-sensor-phase-insights-evidence.ts
default_severity: blocking
description: Every Ideation stage the person sent back is accounted for, and every insight cites at least two sources that exist
category: document-shape
fire_on: gate
matches: "**/approval-handoff/{phase-insights-ideation,initiative-brief}.md"
input_schema:
  output_path: string
  stage_slug: string
output_schema:
  pass: boolean
  findings: string[]
  findings_count: number
timeout_seconds: 60
---

# phase-insights-evidence

Holds the approval of Approval & Handoff until the insights file is there, names each
Ideation stage the person sent back with how many times, and carries at most
three insights, each with four labelled bullets and two sources found in this
record. A gate runs checks only on files that exist, so the check also runs on
the initiative brief, where it reports a missing insights file. It checks that the evidence exists, never whether the insight is wise.
