/**
 * Pipeline orchestrator — the single command to build database.sqlite.
 *
 * Usage:
 *   npx tsx packages/pipeline/src/run.ts              # rule-based parsing
 *   npx tsx packages/pipeline/src/run.ts --llm        # + Claude Haiku parsing
 *   npx tsx packages/pipeline/src/run.ts --threshold=40 --verbose
 *
 * Flags:
 *   --llm            Enable LLM-assisted fragment parsing (requires ANTHROPIC_API_KEY)
 *   --threshold=N    Minimum score to store a combination (default: 30)
 *   --verbose / -v   Print per-step detail
 *   --preview=N      Show top N combinations at the end (default: 20)
 */

import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import { createDatabase, saveDatabase, DB_PATH } from "./db/connection.js";
import { importFromSeed } from "./import.js";
import {
  seedBlockedPatterns,
  initFilter,
  identifyProblematicFragments,
  runContentFilter,
} from "./filter.js";
import { generateCombinations } from "./combine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEED_PATH  = resolve(__dirname, "../data/seed.json");

// ---------------------------------------------------------------------------
// Parse CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);

const useLLM        = args.includes("--llm");
const verbose       = args.includes("--verbose") || args.includes("-v");
const thresholdArg  = args.find((a) => a.startsWith("--threshold="));
const previewArg    = args.find((a) => a.startsWith("--preview="));
const scoreThreshold = thresholdArg ? parseInt(thresholdArg.split("=")[1]!, 10) : 30;
const previewCount   = previewArg   ? parseInt(previewArg.split("=")[1]!, 10)   : 20;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function step(n: number, total: number, label: string) {
  process.stdout.write(`\nStep ${n}/${total}  ${label}…`);
}

function done(detail?: string) {
  process.stdout.write(detail ? `  ✓ ${detail}\n` : "  ✓\n");
}

function elapsed(startMs: number) {
  return `${((Date.now() - startMs) / 1000).toFixed(1)}s`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

console.log("╔═══════════════════════════════════════╗");
console.log("║  Song Title Generator — Pipeline Run  ║");
console.log("╚═══════════════════════════════════════╝");
console.log(`  LLM parsing : ${useLLM ? "enabled (Claude Haiku)" : "disabled (rule-based only)"}`);
console.log(`  Score floor : ${scoreThreshold}`);
console.log(`  Output      : ${DB_PATH}`);

const totalStart = Date.now();
const STEPS = 5;

// ── Step 1: Create database ─────────────────────────────────────────────────
step(1, STEPS, "Creating database");
const db = await createDatabase();
seedBlockedPatterns(db);
done();

// ── Step 2: Import seed data ────────────────────────────────────────────────
step(2, STEPS, "Importing seed data");
const importStart = Date.now();
const importStats = await importFromSeed(db, SEED_PATH, { useLLM, verbose });
done(
  `${importStats.artists} artists · ` +
  `${importStats.songs} songs · ` +
  `${importStats.fragments} fragments  [${elapsed(importStart)}]`
);

// ── Step 3: Initialise content filter ───────────────────────────────────────
step(3, STEPS, "Initialising content filter");
initFilter(db);
identifyProblematicFragments(db);
done();

// ── Step 4: Generate combinations ───────────────────────────────────────────
step(4, STEPS, "Generating combinations");
const comboStart = Date.now();
const comboStats = generateCombinations(db, { scoreThreshold, verbose });
done(
  `${comboStats.inserted.toLocaleString()} stored  ` +
  `(of ${comboStats.pairs_checked.toLocaleString()} checked)  [${elapsed(comboStart)}]`
);
if (verbose) {
  console.log(`         Rejected:  ${comboStats.rejected_same_song.toLocaleString()} same-song`);
  console.log(`                    ${comboStats.rejected_grammar.toLocaleString()} grammar`);
  console.log(`                    ${comboStats.rejected_score.toLocaleString()} below score floor`);
  console.log(`                    ${comboStats.rejected_filter} content filter`);
}

// ── Step 5: Post-processing filter sweep ────────────────────────────────────
step(5, STEPS, "Content filter sweep");
const filterStats = runContentFilter(db);
done(`removed ${filterStats.removed} combination(s)`);

// ── Save ────────────────────────────────────────────────────────────────────
console.log("\nSaving…");
saveDatabase(db);

// ── Preview top combinations ─────────────────────────────────────────────────
const previewRows = db.exec(`
  SELECT text, ROUND(score) AS score, prefix_artist, suffix_artist
  FROM combinations
  ORDER BY score DESC
  LIMIT ${previewCount}
`);

console.log(`\n── Top ${previewCount} combinations ──────────────────────────────`);
if (previewRows[0]) {
  for (const [text, score, pa, sa] of previewRows[0].values) {
    const title  = String(text).padEnd(40);
    const rating = String(score).padStart(3);
    console.log(`  [${rating}]  ${title}  ${pa} × ${sa}`);
  }
} else {
  console.log("  (no combinations generated — try lowering --threshold)");
}

// ── Final summary ─────────────────────────────────────────────────────────────
const finalCount = db.exec("SELECT COUNT(*) FROM combinations")[0]?.values[0]?.[0] ?? 0;

db.close();

console.log("\n─────────────────────────────────────────────────");
console.log(`  Artists       : ${importStats.artists}`);
console.log(`  Songs         : ${importStats.songs}`);
console.log(`  Fragments     : ${importStats.fragments}`);
console.log(`  Combinations  : ${Number(finalCount).toLocaleString()}`);
console.log(`  Total time    : ${elapsed(totalStart)}`);
console.log("─────────────────────────────────────────────────");
