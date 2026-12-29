// The phase-insights plugin's own checks: its content, the facts it reads from
// a record, what its evidence sensor holds back, and that it composes into
// Approval & Handoff before that stage's Completion Handoff.
//
// Run: bun test plugins/phase-insights/tests/plugin.test.ts

import { NATIVE_FIXTURE_SETUP_TIMEOUT_MS, NATIVE_STARTUP_TIMEOUT_MS, remainingOperationTimeoutMs } from "../../../tests/harness/test-budget.ts";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanupTestProject, createOrchestrationTestProject, seededRecordDir, seededStateFile } from "../../../tests/harness/fixtures.ts";
import { validatePluginContent } from "../../../tests/harness/plugin-kit.ts";
import { check } from "../tools/aidlc-sensor-phase-insights-evidence.ts";
import { phaseFacts } from "../tools/phase-insights-facts.ts";

setDefaultTimeout(NATIVE_FIXTURE_SETUP_TIMEOUT_MS);

const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = join(PLUGIN_ROOT, "..", "..");
const CLAUDE_DIST = join(REPO_ROOT, "dist", "claude");
const PLUGIN_DIST = join(REPO_ROOT, "dist", "plugins", "phase-insights", "claude");

let tmp = "";
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "aidlc-phase-insights-"));
});
afterAll(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

const row = (time: string, event: string, fields: Record<string, string>) =>
  [`\n## ${event}`, `**Timestamp**: ${time}`, `**Event**: ${event}`, ...Object.entries(fields).map(([k, v]) => `**${k}**: ${v}`), ""].join("\n");

let made = 0;
/** A space with one record: rough-mockups sent back twice, its diary stopped before that. */
function makeRecord(eol = "\n"): string {
  const memory = join(tmp, `space-${++made}`, "memory");
  const record = join(tmp, `space-${made}`, "intents", "260101-demo");
  const put = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text.replace(/\n/g, eol));
  };
  put(join(memory, "project.md"), "## Corrections\n- ALWAYS ask first (learned 2026-01-01) <!-- cid:260101-demo:scope-definition:ab -->\n- ALWAYS other work <!-- cid:250101-old:scope-definition:cd -->\n");
  // The later shard holds the earlier rows.
  put(join(record, "audit", "a.md"), [
    row("2026-01-02T08:00:00Z", "SESSION_COMPACTED", {}),
    row("2026-01-02T09:00:00Z", "GATE_REJECTED", { Stage: "rough-mockups", Feedback: "one\\ntwo", "Conductor Summary": "one" }),
    row("2026-01-02T09:05:00Z", "GATE_REJECTED", { Stage: "requirements-analysis", Feedback: "another phase" }),
    row("2026-01-02T09:10:00Z", "QUESTION_ANSWERED", { Stage: "approval-handoff", Details: "Q4: B" }),
    row("2026-01-02T09:11:00Z", "QUESTION_ANSWERED", { Stage: "approval-handoff", Details: "Q4: A" }),
  ].join("\n---\n"));
  put(join(record, "audit", "b.md"), [
    row("2026-01-01T09:00:00Z", "REVIEW_COMPLETED", { Stage: "rough-mockups", Verdict: "NOT-READY" }),
    row("2026-01-01T10:00:00Z", "GATE_REJECTED", { Stage: "rough-mockups", Feedback: "first" }),
    row("2026-01-01T11:00:00Z", "REVIEW_COMPLETED", { Stage: "rough-mockups", Verdict: "READY" }),
  ].join("\n---\n"));
  put(join(record, "ideation", "rough-mockups", "memory.md"), "## Interpretations\n<!-- example: 2026-05-29T10:14:32Z -->\n- 2026-01-01T08:00:00Z - note\n");
  for (const [n, now] of [["01", "New"], ["02", "Still applies"], ["03", "Still applies"]]) {
    put(join(record, "ideation", "rough-mockups", "reviews", `review-${n}.md`), `| ID | Now | Severity | Note |\n|---|---|---|---|\n| R-01 | ${now} | Major | a \\| b |\n| R-02 | Fixed | Minor | c |\n`);
  }
  put(join(record, "ideation", "approval-handoff", "approval-handoff-questions.md"), "## Q4. Scope\n\nA. Later\nB. Now\n\n[Answer]: B - now\n");
  return record;
}

const INSIGHT = `### Open findings never reached the person
- **What happened:** sent back after READY [audit 2026-01-01T10:00:00Z]
- **Cause:** the finding was known [ideation/rough-mockups/reviews/review-02.md R-01]
- **Change:** ask it before the approval
- **How we will know:** no send-back on a known finding
`;
const SENT_BACK = "## Sent Back\n- rough-mockups: 2 times, late questions\n";

function checked(record: string, text: string): string[] {
  const file = join(record, "ideation", "approval-handoff", "phase-insights-ideation.md");
  writeFileSync(file, text);
  return check(file);
}

describe("phase-insights content", () => {
  test("passes the reusable plugin content validator", () => {
    expect(validatePluginContent(PLUGIN_ROOT)).toEqual([]);
  });
});

describe("phase-insights facts", () => {
  for (const [name, eol] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
    test(`reads send-backs, open findings, changed answers and diaries from an ${name} record`, () => {
      const facts = phaseFacts(makeRecord(eol));
      const mockups = facts.stages.find((stage) => stage.stage === "rough-mockups");
      expect(mockups?.sent_back).toEqual([
        { at: "2026-01-01T10:00:00Z", their_words: "first", agent_read_it_as: null, review_verdict_before: "NOT-READY" },
        { at: "2026-01-02T09:00:00Z", their_words: "one\ntwo", agent_read_it_as: "one", review_verdict_before: "READY" },
      ]);
      expect(mockups?.open_over_reviews.map(({ id, first_raised, reviews }) => [id, first_raised, reviews.length])).toEqual([
        ["R-01", "ideation/rough-mockups/reviews/review-01.md", 2],
      ]);
      expect(mockups?.open_over_reviews[0].note).toBe("a \\| b");
      expect(mockups?.diary).toEqual({
        entries: { Interpretations: 1 },
        last_entry: "2026-01-01T08:00:00Z",
        empty: false,
        stopped_before_last_send_back: true,
      });
      const handoff = facts.stages.find((stage) => stage.stage === "approval-handoff");
      expect(handoff?.changed_answers.map(({ question, given }) => [question, given.map((g) => g.answer)])).toEqual([["Q4", ["B", "A"]]]);
      expect(handoff?.answers_not_matching_file).toEqual([{ question: "Q4", at: "2026-01-02T09:11:00Z", audit: "A", file: "B - now" }]);
      expect(facts.session_breaks).toEqual([{ at: "2026-01-02T08:00:00Z", event: "SESSION_COMPACTED" }]);
      expect(handoff?.diary.empty).toBe(true);
      expect(facts.learnings_kept).toEqual([{ file: "project.md", text: "ALWAYS ask first (learned 2026-01-01)" }]);
    });
  }
});

describe("phase-insights evidence sensor", () => {
  test("passes insights whose sources exist, and a file with none once the send-backs are accounted for", () => {
    const record = makeRecord("\r\n");
    expect(checked(record, `## Insights\n${INSIGHT}\n${SENT_BACK}`)).toEqual([]);
    expect(checked(record, `## Insights\nNone\n\n${SENT_BACK}`)).toEqual([]);
    const explained = INSIGHT.replace("00:00Z]", "00:00Z: sent back]").replace("review-02.md R-01]", "review-02.md R-01: open finding]");
    expect(checked(record, `## Insights\n${explained}\n${SENT_BACK}`)).toEqual([]);
  });

  test("holds back a stage that was sent back and is missing, or counted wrong", () => {
    const record = makeRecord();
    expect(checked(record, "## Insights\nNone\n")[0]).toContain("rough-mockups was sent back 2 time(s)");
    expect(checked(record, "## Sent Back\n- rough-mockups: 12 times\n")).toHaveLength(1);
  });

  test("holds back a source that is not in the record", () => {
    const record = makeRecord();
    const invented = INSIGHT.replace("2026-01-01T10:00:00Z", "2026-01-01T10:00:01Z").replace("review-02.md R-01", "review-02.md R-09");
    const findings = checked(record, `## Insights\n${invented}\n${SENT_BACK}`);
    expect(findings.join("\n")).toContain("no audit row has that time");
    expect(findings.join("\n")).toContain("R-09 is not in that file");
    expect(findings.join("\n")).toContain("0 source(s)");
    const outside = INSIGHT.replace("ideation/rough-mockups/reviews/review-02.md R-01", "../../memory/project.md");
    expect(checked(record, `## Insights\n${outside}\n${SENT_BACK}`).join("\n")).toContain("no such file in this record");
  });

  test("holds back a fourth insight and an insight without its four parts", () => {
    const record = makeRecord();
    expect(checked(record, `## Insights\n${INSIGHT.repeat(4)}\n${SENT_BACK}`)).toEqual(["4 insights: keep the 3 most costly"]);
    const short = INSIGHT.replace("- **How we will know:** no send-back on a known finding\n", "");
    expect(checked(record, `## Insights\n${short}\n${SENT_BACK}`)[0]).toContain("3 labelled bullets");
  });
});

describe("phase-insights composed into an install", () => {
  let project = "";
  const run = (args: string[], env: Record<string, string> = {}) => {
    const result = spawnSync(process.execPath, args, {
      cwd: project,
      encoding: "utf-8",
      timeout: remainingOperationTimeoutMs(NATIVE_STARTUP_TIMEOUT_MS),
      env: { ...process.env, CLAUDE_PROJECT_DIR: project, AIDLC_HARNESS_DIR: ".claude", ...env },
    });
    return { status: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
  };
  const aidlc = (...args: string[]) => {
    const result = run([join(project, ".claude", "tools", "aidlc.ts"), ...args]);
    expect(result.status, result.out).toBe(0);
    return result.stdout;
  };
  beforeAll(() => {
    project = createOrchestrationTestProject();
    cpSync(join(CLAUDE_DIST, ".claude"), join(project, ".claude"), { recursive: true });
    cpSync(makeRecord(), seededRecordDir(project), { recursive: true });
    writeFileSync(seededStateFile(project), [
      "# AI-DLC State Tracking", "", "- **Workflow**: feature", "- **State Version**: 8", "- **Scope**: feature",
      "- **Phase**: ideation", "- **Current Stage**: approval-handoff", "- **Summary Confirmation**: off", "", "- [-] approval-handoff — EXECUTE", "",
    ].join("\n"));
    aidlc("engine", "plugin", "sync", "--harness-dir", ".claude", "--plugin-root", PLUGIN_DIST);
  });
  afterAll(() => cleanupTestProject(project));

  test("adds its step before the Completion Handoff, its check, and its command", () => {
    const stage = readFileSync(join(project, ".claude", "aidlc-common", "stages", "ideation", "approval-handoff.md"), "utf-8");
    const step = stage.indexOf("### Step 4b (phase-insights)");
    expect(step).toBeGreaterThan(stage.indexOf("### Step 4:"));
    expect(step).toBeLessThan(stage.search(/^### Step \d+: Completion Handoff/m));

    const graph = JSON.parse(readFileSync(join(project, ".claude", "tools", "data", "stage-graph.json"), "utf-8"));
    const node = (Array.isArray(graph) ? graph : graph.stages).find((s: { slug: string }) => s.slug === "approval-handoff");
    expect(node.produces).toContain("phase-insights-ideation");
    expect(JSON.stringify(node)).toContain('"id":"phase-insights-evidence"');

    const facts = JSON.parse(aidlc("phase-insights-facts", "--record", seededRecordDir(project)));
    expect(facts.stages.map((s: { stage: string }) => s.stage)).toContain("rough-mockups");
  });

  test("the approval gate stays shut while the insights are missing or unsupported, and opens once they hold up", () => {
    const folder = join(seededRecordDir(project), "ideation", "approval-handoff");
    writeFileSync(join(folder, "initiative-brief.md"), "# Brief\n");
    const gate = () => run([join(project, ".claude", "tools", "aidlc-state.ts"), "gate-start", "approval-handoff", "--project-dir", project], {
      AIDLC_DISABLE_SENSORS: "0",
      AIDLC_ALLOW_DIRECT_STATE_TRANSITIONS: "1",
      AIDLC_SKIP_HUMAN_PRESENCE_GUARD: "1",
    });
    const state = () => readFileSync(seededStateFile(project), "utf-8");

    const missing = gate();
    expect(missing.status, missing.out).toBe(1);
    expect(missing.out).toContain("initiative-brief.md: reported findings");

    const file = join(folder, "phase-insights-ideation.md");
    writeFileSync(file, "## Insights\n\n### We were slow\n\nWork harder.\n");
    const unsupported = gate();
    expect(unsupported.status, unsupported.out).toBe(1);
    expect(unsupported.out).toContain("phase-insights-evidence");
    expect(state()).toContain("- [-] approval-handoff");

    writeFileSync(file, `## Insights\n${INSIGHT}\n${SENT_BACK}\n## Earlier Insights\nNone\n\n## Checked and Dropped\nNone\n`);
    const supported = gate();
    expect(supported.status, supported.out).toBe(0);
    expect(state()).toContain("- [?] approval-handoff");
  });
});
