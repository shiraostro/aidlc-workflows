// Reads one intent record: its audit trail and the Ideation stages in it.
// Self-contained, because a plugin tool cannot count on a core tool beside it.
// The facts command and the evidence sensor share it, so both count the same
// send-backs.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const PHASE = "ideation";
export const INSIGHTS_FILE = join(PHASE, "approval-handoff", "phase-insights-ideation.md");

export type AuditRow = Record<string, string>;

// Records are committed and checked out on Windows too, where every line ends in CRLF.
export function readText(path: string): string {
  return readFileSync(path, "utf-8").replace(/\r\n/g, "\n");
}

export function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

/** Every audit row of the record, oldest first, over all its shards. */
export function auditRows(record: string): AuditRow[] {
  const dir = join(record, "audit");
  if (!isDirectory(dir)) return [];
  const rows = readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .flatMap((name) => readText(join(dir, name)).split(/\n---\n/))
    .map((block) => {
      const row: AuditRow = {};
      for (const line of block.matchAll(/^\*\*([^*\n]+)\*\*: (.*)$/gm)) row[line[1]] ??= line[2];
      return row;
    })
    .filter((row) => row.Event && row.Timestamp && !row.Workflow?.startsWith("single-stage:"));
  // Shards interleave; the sort is stable, so rows of one shard keep their order within a second.
  return rows.sort((a, b) => (a.Timestamp < b.Timestamp ? -1 : a.Timestamp > b.Timestamp ? 1 : 0));
}

export function phaseStages(record: string): string[] {
  const dir = join(record, PHASE);
  return isDirectory(dir) ? readdirSync(dir).filter((name) => isDirectory(join(dir, name))).sort() : [];
}

/** The times the person sent each Ideation stage back at its gate. */
export function sentBackRows(record: string, rows: AuditRow[]): Map<string, AuditRow[]> {
  const stages = new Set(phaseStages(record));
  const out = new Map<string, AuditRow[]>();
  for (const row of rows) {
    if (row.Event !== "GATE_REJECTED" || !stages.has(row.Stage)) continue;
    out.set(row.Stage, [...(out.get(row.Stage) ?? []), row]);
  }
  return out;
}
