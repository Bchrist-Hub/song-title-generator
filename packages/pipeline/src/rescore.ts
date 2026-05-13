/**
 * Rescore all combinations in-place without re-running the full pipeline.
 *
 * Usage:  npx tsx packages/pipeline/src/rescore.ts
 */

import { loadDatabase, saveDatabase } from "./db/connection.js";
import { scoreCombo } from "./score.js";
import type { Mood, PhraseType } from "@song-gen/shared";

type SqlValue = string | number | null | Uint8Array;

const db = await loadDatabase();

const QUERY = `
  SELECT
    c.id,
    c.text,
    pf.mood           AS prefix_mood,
    sf.mood           AS suffix_mood,
    pf.phrase_type    AS prefix_phrase_type,
    sf.phrase_type    AS suffix_phrase_type,
    pf.syllable_count AS prefix_syllables,
    sf.syllable_count AS suffix_syllables,
    ps.popularity     AS prefix_popularity,
    ss.popularity     AS suffix_popularity,
    pa.fame_score     AS prefix_fame,
    sa.fame_score     AS suffix_fame
  FROM combinations c
  JOIN fragments pf ON c.prefix_id = pf.id
  JOIN fragments sf ON c.suffix_id = sf.id
  JOIN songs     ps ON pf.song_id  = ps.id
  JOIN songs     ss ON sf.song_id  = ss.id
  JOIN artists   pa ON ps.artist_id = pa.id
  JOIN artists   sa ON ss.artist_id = sa.id
`;

console.log("Loading combinations for rescoring...");
const stmt = db.prepare(QUERY);
const rows: Record<string, SqlValue>[] = [];
while (stmt.step()) {
  rows.push(stmt.getAsObject() as Record<string, SqlValue>);
}
stmt.free();

console.log(`Rescoring ${rows.length.toLocaleString()} combinations...`);

db.run("BEGIN TRANSACTION");
const updateStmt = db.prepare("UPDATE combinations SET score = ? WHERE id = ?");

let updated = 0;
for (const r of rows) {
  const wordCount = (r.text as string).split(/\s+/).length;
  const breakdown = scoreCombo({
    prefixPopularity: r.prefix_popularity as number,
    suffixPopularity: r.suffix_popularity as number,
    prefixFame:       r.prefix_fame as number,
    suffixFame:       r.suffix_fame as number,
    prefixMood:       r.prefix_mood as Mood,
    suffixMood:       r.suffix_mood as Mood,
    prefixPhraseType: r.prefix_phrase_type as PhraseType,
    suffixPhraseType: r.suffix_phrase_type as PhraseType,
    totalSyllables:   (r.prefix_syllables as number) + (r.suffix_syllables as number),
    wordCount,
  });
  updateStmt.run([breakdown.total, r.id as number]);
  updated++;
}

updateStmt.free();
db.run("COMMIT");

console.log(`Updated ${updated.toLocaleString()} scores.`);

const preview = db.exec(`
  SELECT text, ROUND(score) AS score, prefix_artist, suffix_artist
  FROM combinations ORDER BY score DESC LIMIT 20
`);

console.log("\n── New top 20 ──────────────────────────────");
if (preview[0]) {
  for (const [text, score, pa, sa] of preview[0].values) {
    const title = String(text).padEnd(40);
    const rating = String(score).padStart(3);
    console.log(`  [${rating}]  ${title}  ${pa} × ${sa}`);
  }
}

const stairway = db.exec(`
  SELECT text, ROUND(score) AS score FROM combinations
  WHERE text LIKE '%Stairway to Suffragette%' LIMIT 1
`);
if (stairway[0]) {
  const [text, score] = stairway[0].values[0]!;
  console.log(`\nCalibration check: "${text}" now scores ${score}`);
}

saveDatabase(db);
db.close();
