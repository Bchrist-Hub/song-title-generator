/**
 * Combination generator — the core O(n²) pipeline step.
 *
 * Loads all fragments from the database, generates every grammatically valid
 * cross-song pair, scores each one, and batch-inserts the keepers into the
 * combinations table.
 *
 * Run after fragments are fully inserted (parse + import steps).
 */

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Database } from "sql.js";
import type { Genre, Mood, PhraseType } from "@song-gen/shared";
import { scoreCombo } from "./score.js";
import { isTextBlocked, isFragmentBlocked } from "./filter.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Grammar rules
// ---------------------------------------------------------------------------

const grammarRules: Record<string, string[]> = JSON.parse(
  readFileSync(resolve(__dirname, "../data/grammar-rules.json"), "utf8")
).compatible;

function isGrammarCompatible(prefixType: PhraseType, suffixType: PhraseType): boolean {
  return grammarRules[prefixType]?.includes(suffixType) ?? false;
}

// ---------------------------------------------------------------------------
// Fragment row shape returned by the JOIN query
// ---------------------------------------------------------------------------

interface FragmentCtx {
  frag_id:           number;
  text:              string;
  phrase_type:       PhraseType;
  mood:              Mood;
  syllable_count:    number;
  original_title:    string;
  song_id:           number;
  song_popularity:   number;
  artist_id:         number;
  artist_name:       string;
  artist_slug:       string;
  artist_genre:      Genre;
  artist_fame_score: number;
}

// sql.js returns column values as (string | number | null | Uint8Array)
// and getAsObject() returns Record<string, SqlValue>
type SqlValue = string | number | null | Uint8Array;

function rowToCtx(obj: Record<string, SqlValue>): FragmentCtx {
  return {
    frag_id:           obj.frag_id        as number,
    text:              obj.text           as string,
    phrase_type:       obj.phrase_type    as PhraseType,
    mood:              obj.mood           as Mood,
    syllable_count:    obj.syllable_count as number,
    original_title:    obj.original_title as string,
    song_id:           obj.song_id        as number,
    song_popularity:   obj.song_popularity as number,
    artist_id:         obj.artist_id      as number,
    artist_name:       obj.artist_name    as string,
    artist_slug:       obj.artist_slug    as string,
    artist_genre:      obj.artist_genre   as Genre,
    artist_fame_score: obj.artist_fame_score as number,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FRAGMENT_QUERY = `
  SELECT
    f.id            AS frag_id,
    f.text,
    f.phrase_type,
    f.mood,
    f.syllable_count,
    f.original_title,
    s.id            AS song_id,
    s.popularity    AS song_popularity,
    a.id            AS artist_id,
    a.name          AS artist_name,
    a.slug          AS artist_slug,
    a.genre         AS artist_genre,
    a.fame_score    AS artist_fame_score
  FROM fragments f
  JOIN songs    s ON f.song_id    = s.id
  JOIN artists  a ON s.artist_id  = a.id
  WHERE f.can_start = 1
`;

const SUFFIX_QUERY = FRAGMENT_QUERY.replace("f.can_start = 1", "f.can_end = 1");

function loadFragments(db: Database, sql: string): FragmentCtx[] {
  const stmt = db.prepare(sql);
  const rows: FragmentCtx[] = [];
  while (stmt.step()) {
    rows.push(rowToCtx(stmt.getAsObject() as Record<string, SqlValue>));
  }
  stmt.free();
  return rows;
}

const INSERT_SQL = `
  INSERT OR IGNORE INTO combinations (
    prefix_id, suffix_id, text, score,
    prefix_artist_id, suffix_artist_id,
    prefix_genre,     suffix_genre,
    prefix_text,      prefix_song,  prefix_artist,  prefix_artist_slug,
    suffix_text,      suffix_song,  suffix_artist,  suffix_artist_slug
  ) VALUES (
    ?, ?, ?, ?,
    ?, ?,
    ?, ?,
    ?, ?, ?, ?,
    ?, ?, ?, ?
  )
`;

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export interface CombineOptions {
  scoreThreshold?: number; // default 30 — discard pairs below this score
  verbose?: boolean;
}

export interface CombineStats {
  prefixes:          number;
  suffixes:          number;
  pairs_checked:     number;
  inserted:          number;
  rejected_grammar:  number;
  rejected_same_song: number;
  rejected_score:    number;
  rejected_filter:   number;
  duration_ms:       number;
}

/**
 * Generate all valid hybrid title combinations and write them to the DB.
 *
 * Must be called after all fragments are already in the database.
 * Wraps all inserts in a single transaction for speed.
 */
export function generateCombinations(
  db: Database,
  options: CombineOptions = {}
): CombineStats {
  const threshold = options.scoreThreshold ?? 30;
  const verbose   = options.verbose ?? false;

  const start = Date.now();

  // Load all prefix-eligible and suffix-eligible fragments
  const prefixes = loadFragments(db, FRAGMENT_QUERY);
  const suffixes = loadFragments(db, SUFFIX_QUERY);

  if (verbose) {
    console.log(`  Prefixes: ${prefixes.length}, Suffixes: ${suffixes.length}`);
    console.log(`  Max pairs to check: ${(prefixes.length * suffixes.length).toLocaleString()}`);
  }

  const stats: CombineStats = {
    prefixes:           prefixes.length,
    suffixes:           suffixes.length,
    pairs_checked:      0,
    inserted:           0,
    rejected_grammar:   0,
    rejected_same_song: 0,
    rejected_score:     0,
    rejected_filter:    0,
    duration_ms:        0,
  };

  db.run("BEGIN TRANSACTION");
  const stmt = db.prepare(INSERT_SQL);

  let batchCount = 0;

  for (const pre of prefixes) {
    for (const suf of suffixes) {
      stats.pairs_checked++;

      // Fragment-level block (catches fragments whose text is inherently problematic)
      if (isFragmentBlocked(pre.frag_id) || isFragmentBlocked(suf.frag_id)) {
        stats.rejected_filter++;
        continue;
      }

      // No self-combinations (same song)
      if (pre.song_id === suf.song_id) {
        stats.rejected_same_song++;
        continue;
      }

      // Grammar compatibility
      if (!isGrammarCompatible(pre.phrase_type, suf.phrase_type)) {
        stats.rejected_grammar++;
        continue;
      }

      // Score
      const breakdown = scoreCombo({
        prefixPopularity:  pre.song_popularity,
        suffixPopularity:  suf.song_popularity,
        prefixFame:        pre.artist_fame_score,
        suffixFame:        suf.artist_fame_score,
        prefixMood:        pre.mood,
        suffixMood:        suf.mood,
        prefixPhraseType:  pre.phrase_type,
        suffixPhraseType:  suf.phrase_type,
        totalSyllables:    pre.syllable_count + suf.syllable_count,
        wordCount:         (pre.text + " " + suf.text).split(/\s+/).length,
      });

      if (breakdown.total < threshold) {
        stats.rejected_score++;
        continue;
      }

      const text = `${pre.text} ${suf.text}`;

      // Inline text-level filter (catches combinations whose joined text is offensive)
      if (isTextBlocked(text)) {
        stats.rejected_filter++;
        continue;
      }

      stmt.run([
        pre.frag_id,        suf.frag_id,
        text,               breakdown.total,
        pre.artist_id,      suf.artist_id,
        pre.artist_genre,   suf.artist_genre,
        pre.text,           pre.original_title, pre.artist_name, pre.artist_slug,
        suf.text,           suf.original_title, suf.artist_name, suf.artist_slug,
      ]);

      stats.inserted++;
      batchCount++;

      // Checkpoint every 10,000 inserts — the prepared statement stays valid
      // across COMMIT/BEGIN in sql.js, so no need to free and recreate it.
      if (batchCount >= 10_000) {
        db.run("COMMIT");
        db.run("BEGIN TRANSACTION");
        batchCount = 0;
      }
    }
  }

  stmt.free();
  db.run("COMMIT");

  stats.duration_ms = Date.now() - start;
  return stats;
}
