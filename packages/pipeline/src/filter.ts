/**
 * Content filter — removes offensive hybrid titles before they reach users.
 *
 * Three layers (applied in order):
 *   1. Hardcoded baseline  — blocked_words and blocked_phrases from blocklist.json.
 *                            Fast regex, compiled once at module load.
 *   2. DB patterns         — rows from the blocked_patterns table. Supports
 *                            exact strings or JavaScript regex syntax (/pattern/flags).
 *                            Load with initFilter(db) before running combine.
 *   3. Fragment exclusion  — fragment IDs that produce disproportionately many
 *                            bad combos (populated by identifyProblematicFragments).
 *
 * Usage in pipeline:
 *   await initFilter(db);                  // load DB patterns
 *   generateCombinations(db, …);           // create pairs (filter applied inline)
 *   const stats = runContentFilter(db);    // post-processing sweep (belt-and-suspenders)
 */

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Database } from "sql.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(__dirname, "../data");

// ---------------------------------------------------------------------------
// Load baseline blocklist from data file
// ---------------------------------------------------------------------------

const { blocked_words, blocked_phrases } = JSON.parse(
  readFileSync(resolve(DATA, "blocklist.json"), "utf8")
) as { blocked_words: string[]; blocked_phrases: string[] };

// Whole-word regex for each blocked word (case-insensitive)
const wordRegexes: RegExp[] = blocked_words.map(
  (w) => new RegExp(`\\b${escapeRegex(w)}\\b`, "i")
);

// Substring regex for each blocked phrase (case-insensitive)
const phraseRegexes: RegExp[] = blocked_phrases.map(
  (p) => new RegExp(escapeRegex(p), "i")
);

// ---------------------------------------------------------------------------
// Dynamic patterns loaded from DB
// ---------------------------------------------------------------------------

let dbPatterns: RegExp[] = [];
let blockedFragmentIds = new Set<number>();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseDbPattern(raw: string): RegExp | null {
  // Accept either /pattern/flags syntax or plain substring
  const reMatch = raw.match(/^\/(.+)\/([gimsuy]*)$/);
  try {
    if (reMatch) {
      return new RegExp(reMatch[1], reMatch[2]);
    }
    return new RegExp(escapeRegex(raw), "i");
  } catch {
    console.warn(`filter: invalid pattern ignored: ${raw}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load blocked patterns from the DB's blocked_patterns table.
 * Call this once before running the combine step.
 */
export function initFilter(db: Database): void {
  dbPatterns = [];
  const result = db.exec("SELECT pattern FROM blocked_patterns");
  const rows = result[0]?.values ?? [];
  for (const [raw] of rows) {
    const re = parseDbPattern(String(raw));
    if (re) dbPatterns.push(re);
  }
}

/**
 * Fast inline check — returns true if text should be blocked.
 * Called for every candidate during combine, so must be O(k) on pattern count.
 */
export function isTextBlocked(text: string): boolean {
  const lower = text.toLowerCase();

  for (const re of wordRegexes)   if (re.test(lower)) return true;
  for (const re of phraseRegexes) if (re.test(lower)) return true;
  for (const re of dbPatterns)    if (re.test(lower)) return true;

  return false;
}

/** Returns true if a fragment ID has been flagged for exclusion. */
export function isFragmentBlocked(fragId: number): boolean {
  return blockedFragmentIds.has(fragId);
}

/**
 * Seed the blocked_patterns table with the JSON blocklist so users can
 * inspect and edit patterns via the DB. Safe to call multiple times (IGNORE).
 */
export function seedBlockedPatterns(db: Database): void {
  const stmt = db.prepare(
    "INSERT OR IGNORE INTO blocked_patterns (pattern) VALUES (?)"
  );
  for (const w of blocked_words) {
    stmt.run([`/\\b${escapeRegex(w)}\\b/i`]);
  }
  for (const p of blocked_phrases) {
    stmt.run([p]);
  }
  stmt.free();
}

// ---------------------------------------------------------------------------
// Post-processing sweep
// ---------------------------------------------------------------------------

export interface FilterStats {
  scanned:  number;
  removed:  number;
  duration_ms: number;
}

/**
 * Post-processing content filter pass.
 *
 * Scans every row in the combinations table and deletes any that match a
 * blocked pattern. Run this after generateCombinations() as a safety net.
 */
export function runContentFilter(db: Database): FilterStats {
  const start = Date.now();
  let scanned = 0;
  let removed = 0;

  // Fetch all combination IDs and text in batches
  const result = db.exec("SELECT id, text FROM combinations");
  const rows = result[0]?.values ?? [];

  const toDelete: number[] = [];

  for (const [id, text] of rows) {
    scanned++;
    if (isTextBlocked(String(text))) {
      toDelete.push(id as number);
    }
  }

  if (toDelete.length > 0) {
    // Delete in one shot — SQLite handles large IN lists fine at this scale
    const placeholders = toDelete.map(() => "?").join(",");
    db.run(`DELETE FROM combinations WHERE id IN (${placeholders})`, toDelete);
    removed = toDelete.length;
  }

  return { scanned, removed, duration_ms: Date.now() - start };
}

/**
 * Identify fragments whose text matches a blocked pattern and add their IDs
 * to the in-memory exclusion set. Call before generateCombinations so the
 * combiner can skip them with isFragmentBlocked().
 */
export function identifyProblematicFragments(db: Database): void {
  blockedFragmentIds = new Set();
  const result = db.exec("SELECT id, text FROM fragments");
  const rows = result[0]?.values ?? [];

  for (const [id, text] of rows) {
    if (isTextBlocked(String(text))) {
      blockedFragmentIds.add(id as number);
    }
  }

  if (blockedFragmentIds.size > 0) {
    console.log(`  Filter: flagged ${blockedFragmentIds.size} problematic fragment(s) for exclusion`);
  }
}
