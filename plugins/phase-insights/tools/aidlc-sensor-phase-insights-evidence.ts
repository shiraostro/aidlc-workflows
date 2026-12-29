// phase-insights-evidence sensor: prints {"pass","findings","findings_count"}
// for the insights file, or the initiative brief beside it, after --output-path. It checks that what the file cites
// exists in the record; whether an insight is a good one is the person's call.

import { existsSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type AuditRow, auditRows, INSIGHTS_FILE, readText, sentBackRows } from "./phase-insights-record.ts";

const MAX_INSIGHTS = 3;

/** Why a cited source does not count, or null when it is found in the record. */
function sourceProblem(record: string, rows: AuditRow[], source: string): string | null {
  const event = /^audit (\S+)$/.exec(source);
  if (event) return rows.some((row) => row.Timestamp === event[1]) ? null : "no audit row has that time";
  const [, path, finding] = /^(.*?)(?:\s+(R-\d+))?$/.exec(source) ?? [];
  const file = resolve(record, path);
  if (!file.startsWith(resolve(record) + sep) || !existsSync(file)) return "no such file in this record";
  if (finding && !new RegExp(`\\b${finding}\\b`).test(readText(file))) return `${finding} is not in that file`;
  return null;
}

export function check(file: string): string[] {
  const record = dirname(dirname(dirname(resolve(file))));
  const text = readText(file);
  const rows = auditRows(record);
  const findings: string[] = [];

  for (const [stage, times] of sentBackRows(record, rows)) {
    const accounted = text.split("\n").some((line) =>
      new RegExp(`(?<![\\w-])${stage}(?![\\w-])`).test(line) && new RegExp(`(?<!\\d)${times.length}(?!\\d)`).test(line));
    if (!accounted) {
      findings.push(`${stage} was sent back ${times.length} time(s): add a line under Sent Back with its name, ${times.length}, and the cause`);
    }
  }

  const insights = text.split(/^(?=#{1,3} )/m).filter((block) => block.startsWith("### "));
  if (insights.length > MAX_INSIGHTS) findings.push(`${insights.length} insights: keep the ${MAX_INSIGHTS} most costly`);
  for (const block of insights) {
    const name = block.split("\n")[0].slice(4).trim();
    const labelled = block.match(/^[-*] \*\*[^*\n]+\*\*/gm)?.length ?? 0;
    if (labelled < 4) findings.push(`"${name}" has ${labelled} labelled bullets, needs 4: what happened, the cause, what to change, how we will know`);
    const cited = new Set([...block.matchAll(/\[`?(audit \d{4}-[\dT:.-]+Z|[^\]\s`:]+\.md(?:`?\s+R-\d+)?)`?(?::[^\]]*)?\]/g)].map((match) => match[1].replace("`", "")));
    let found = 0;
    for (const source of cited) {
      const problem = sourceProblem(record, rows, source);
      if (problem === null) found++;
      else findings.push(`"${name}" cites [${source}]: ${problem}`);
    }
    if (found < 2) findings.push(`"${name}" has ${found} source(s) found in this record, needs 2`);
  }
  return findings;
}

export function main(argv: string[]): void {
  const at = argv.indexOf("--output-path");
  const file = at < 0 ? undefined : argv[at + 1];
  if (!file) {
    process.stderr.write("aidlc-sensor-phase-insights-evidence: --output-path is required\n");
    process.exit(1);
  }
  // A gate skips an output that was never written, so the brief's run is the one
  // that notices; the insights file's own run does the rest.
  const insights = join(dirname(file), basename(INSIGHTS_FILE));
  const findings = !existsSync(insights)
    ? [`${INSIGHTS_FILE} is missing: write it as Step 4b says`]
    : basename(file) === basename(INSIGHTS_FILE) ? check(insights) : [];
  process.stdout.write(`${JSON.stringify({ pass: findings.length === 0, findings, findings_count: findings.length })}\n`);
}

if (import.meta.main) main(process.argv.slice(2));
