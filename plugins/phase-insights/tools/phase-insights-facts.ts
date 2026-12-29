// Prints, as JSON, what happened across the Ideation phase of one record. Every
// field is copied or counted; what it means is the agent's to judge.
//
//   phase-insights-facts --record <record dir>

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  type AuditRow,
  auditRows,
  INSIGHTS_FILE,
  isDirectory,
  PHASE,
  phaseStages,
  readText,
  sentBackRows,
} from "./phase-insights-record.ts";

const words = (text: string | undefined): string => (text ?? "").replace(/\\n/g, "\n");

function tableRows(text: string): string[][] {
  return text
    .split("\n")
    .filter((line) => /^\|\s*R-\d+\s*\|/.test(line))
    .map((line) => line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim()));
}

/** Findings a later review still found open, most rounds first. */
function openOverReviews(record: string, stage: string) {
  const dir = join(record, PHASE, stage, "reviews");
  if (!isDirectory(dir)) return [];
  const found = new Map<string, { id: string; first_raised: string; severities: string[]; reviews: string[]; note: string }>();
  const firstRaised = new Map<string, string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".md")).sort()) {
    for (const [id, now, severity, note] of tableRows(readText(join(dir, file)))) {
      // A first review lists its findings in another table; any row naming the ID counts as raised.
      if (!firstRaised.has(id)) firstRaised.set(id, `${PHASE}/${stage}/reviews/${file}`);
      if (!/^(still applies|open|unresolved)$/i.test(now)) continue;
      const entry = found.get(id) ?? { id, first_raised: firstRaised.get(id) ?? "", severities: [], reviews: [], note: "" };
      if (!entry.severities.includes(severity)) entry.severities.push(severity);
      entry.reviews.push(`${PHASE}/${stage}/reviews/${file}`);
      entry.note = note ?? "";
      found.set(id, entry);
    }
  }
  return [...found.values()].sort((a, b) => b.reviews.length - a.reviews.length);
}

/** Answers whose option letter in the questions file is not the last one the audit holds. */
function answersNotMatchingFile(record: string, rows: AuditRow[], stage: string) {
  const path = join(record, PHASE, stage, `${stage}-questions.md`);
  if (!existsSync(path)) return [];
  const inFile = new Map<string, string>();
  let question = "";
  for (const line of readText(path).split("\n")) {
    if (/^#{2,3} /.test(line)) question = /\b(Q\d+)\b/.exec(line)?.[1] ?? "";
    const answer = /^\[Answer\]:\s*(.+)$/.exec(line)?.[1];
    if (question && answer) inFile.set(question, answer.trim());
  }
  const inAudit = new Map<string, { at: string; answer: string }>();
  for (const row of rows) {
    if (row.Event !== "QUESTION_ANSWERED" || row.Stage !== stage) continue;
    const match = /^(Q\d+):\s*(.+)$/.exec(row.Details ?? "");
    if (match) inAudit.set(match[1], { at: row.Timestamp, answer: match[2] });
  }
  const letter = (answer: string) => /^([A-Z])(?![A-Za-z])/.exec(answer)?.[1];
  return [...inAudit].flatMap(([name, { at, answer }]) => {
    const written = inFile.get(name);
    if (!written || !letter(written) || !letter(answer) || letter(written) === letter(answer)) return [];
    return [{ question: name, at, audit: answer, file: written }];
  });
}

/** Questions the person answered more than once with a different answer. */
function changedAnswers(rows: AuditRow[], stage: string) {
  const answers = new Map<string, { at: string; answer: string }[]>();
  for (const row of rows) {
    if (row.Event !== "QUESTION_ANSWERED" || row.Stage !== stage) continue;
    const match = /^(Q\d+):\s*(.+)$/.exec(row.Details ?? "");
    if (!match) continue;
    const given = answers.get(match[1]) ?? [];
    if (given.at(-1)?.answer !== match[2]) given.push({ at: row.Timestamp, answer: match[2] });
    answers.set(match[1], given);
  }
  return [...answers].filter(([, given]) => given.length > 1).map(([question, given]) => ({ question, given }));
}

function diary(record: string, stage: string, lastSentBack: string | undefined) {
  const path = join(record, PHASE, stage, "memory.md");
  const entries: Record<string, number> = {};
  let last: string | null = null;
  let heading = "";
  for (const line of existsSync(path) ? readText(path).split("\n") : []) {
    if (line.startsWith("## ")) heading = line.slice(3).trim();
    const at = /^- (\d{4}-\d\d-\d\dT[\d:.]+Z)/.exec(line)?.[1];
    if (!at) continue;
    entries[heading] = (entries[heading] ?? 0) + 1;
    if (last === null || at > last) last = at;
  }
  return {
    entries,
    last_entry: last,
    empty: last === null,
    stopped_before_last_send_back: lastSentBack !== undefined && (last === null || last < lastSentBack),
  };
}

function stageFacts(record: string, rows: AuditRow[], sentBack: AuditRow[], stage: string) {
  const own = rows.filter((row) => row.Stage === stage);
  const reviews = own.filter((row) => row.Event === "REVIEW_COMPLETED");
  return {
    stage,
    sent_back: sentBack.map((row) => ({
      at: row.Timestamp,
      their_words: words(row.Feedback),
      agent_read_it_as: row["Conductor Summary"] ? words(row["Conductor Summary"]) : null,
      review_verdict_before: rows
        .slice(0, rows.indexOf(row))
        .findLast((before) => before.Event === "REVIEW_COMPLETED" && before.Stage === stage)?.Verdict ?? null,
    })),
    reviews: reviews.map((row) => ({ at: row.Timestamp, verdict: row.Verdict })),
    redone: rows
      .filter((row) => row.Event === "STAGE_JUMPED" && row.Direction === "REDO" && row.Target === stage)
      .map((row) => row.Timestamp),
    open_over_reviews: openOverReviews(record, stage),
    changed_answers: changedAnswers(rows, stage),
    answers_not_matching_file: answersNotMatchingFile(record, rows, stage),
    learnings_asked: own.filter((row) => row.Event === "DECISION_RECORDED" && row["Question Kind"] === "learnings-note").length,
    diary: diary(record, stage, sentBack.at(-1)?.Timestamp),
  };
}

/** Practice lines this piece of work already added to the space's method files. */
function keptLearnings(record: string) {
  const memory = join(dirname(dirname(record)), "memory");
  const mark = `<!-- cid:${basename(record)}:`;
  return ["project.md", "team.md"].flatMap((file) => {
    const path = join(memory, file);
    if (!existsSync(path)) return [];
    return readText(path)
      .split("\n")
      .filter((line) => line.includes(mark))
      .map((line) => ({ file, text: line.slice(0, line.indexOf("<!-- cid:")).replace(/^- /, "").trim() }));
  });
}

export function phaseFacts(record: string) {
  const rows = auditRows(record);
  const sentBack = sentBackRows(record, rows);
  const intents = dirname(record);
  return {
    record: basename(record),
    phase: PHASE,
    stages: phaseStages(record).map((stage) => stageFacts(record, rows, sentBack.get(stage) ?? [], stage)),
    session_breaks: rows
      .filter((row) => row.Event === "SESSION_RESUMED" || row.Event === "SESSION_COMPACTED")
      .map((row) => ({ at: row.Timestamp, event: row.Event })),
    learnings_kept: keptLearnings(record),
    earlier_insight_files: readdirSync(intents)
      .filter((name) => name !== basename(record) && existsSync(join(intents, name, INSIGHTS_FILE)))
      .sort()
      .map((name) => join(intents, name, INSIGHTS_FILE)),
  };
}

export function main(argv: string[]): void {
  const at = argv.indexOf("--record");
  const given = at < 0 ? undefined : argv[at + 1];
  if (!given) {
    process.stderr.write("Usage: phase-insights-facts --record <record dir>\n");
    process.exit(1);
  }
  const record = resolve(process.env.AIDLC_PROJECT_DIR ?? process.cwd(), given);
  if (!isDirectory(join(record, PHASE))) {
    process.stderr.write(`No ${PHASE} folder in ${record}. Pass this piece of work's record folder.\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify(phaseFacts(record), null, 2)}\n`);
}

if (import.meta.main) main(process.argv.slice(2));
