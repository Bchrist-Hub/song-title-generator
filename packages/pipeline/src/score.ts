/**
 * Scoring engine — rates hybrid title candidates on a 0-100 scale.
 *
 * score = recognizability + cadence + tonal_contrast + grammar_quality + length_penalty
 *
 * Genre distance (semantic collision) is NOT part of the pre-computed score.
 * It's applied at query time by the API, scaled by filter context.
 */

import { readFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";
import type { Genre, Mood, PhraseType } from "@song-gen/shared";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = resolve(__dirname, "../data");

// ---------------------------------------------------------------------------
// Load lookup tables once at module initialisation
// ---------------------------------------------------------------------------

const genreDistances: Record<string, number> = JSON.parse(
  readFileSync(resolve(DATA, "genre-distances.json"), "utf8")
).distances;

const moodDistances: Record<string, number> = JSON.parse(
  readFileSync(resolve(DATA, "mood-distances.json"), "utf8")
).distances;

/** Look up a symmetrical distance table: tries both key orders. */
function lookupDistance(
  table: Record<string, number>,
  a: string,
  b: string
): number {
  if (a === b) return 0;
  return table[`${a}+${b}`] ?? table[`${b}+${a}`] ?? 0;
}

// ---------------------------------------------------------------------------
// Individual score components
// ---------------------------------------------------------------------------

/**
 * Recognizability (0–35): favour combinations from famous songs.
 * Formula ensures both songs need to be well-known to score high.
 */
export function scoreRecognizability(
  prefixPopularity: number,
  suffixPopularity: number,
  prefixFame: number,
  suffixFame: number
): number {
  const popularityScore =
    (prefixPopularity / 100) * 17.5 + (suffixPopularity / 100) * 17.5;
  const fameFactor = (prefixFame + suffixFame) / 20;
  return Math.round(Math.min(35, popularityScore * fameFactor));
}

/**
 * Semantic collision (0–25): reward cross-genre combinations.
 * Same-genre = boring. Opposite-ends-of-the-spectrum = funny.
 */
export function scoreSemanticCollision(
  prefixGenre: Genre,
  suffixGenre: Genre
): number {
  return lookupDistance(genreDistances, prefixGenre, suffixGenre);
}

/**
 * Cadence (0–25): reward titles with a natural rhythmic length.
 * Sweet spot: 4–6 syllables total.
 */
export function scoreCadence(totalSyllables: number): number {
  if (totalSyllables >= 4 && totalSyllables <= 6) return 25;
  if (totalSyllables === 3 || totalSyllables === 7) return 19;
  if (totalSyllables === 8 || totalSyllables === 9) return 12;
  if (totalSyllables < 3) return 6;
  return 0; // > 9
}

/**
 * Tonal contrast (0–20): reward mood clashes.
 * "Enter" (aggressive) + "Purple Rain" (romantic) = comedy gold.
 */
export function scoreTonalContrast(
  prefixMood: Mood,
  suffixMood: Mood
): number {
  const raw = lookupDistance(moodDistances, prefixMood, suffixMood);
  return Math.round(raw * (20 / 15));
}

/**
 * Length penalty (0 to –10): penalise wordy titles.
 */
export function scoreLengthPenalty(wordCount: number): number {
  if (wordCount <= 5) return 0;
  if (wordCount === 6) return -3;
  if (wordCount === 7) return -6;
  return -10; // 8+
}

/**
 * Grammar quality (0–20): reward structurally well-formed phrase-type pairings.
 *
 * The grammar matrix already blocks incompatible pairs; this adds a gradient
 * so that e.g. prep_phrase+standalone_noun outscores standalone_noun+standalone_noun.
 * Two nouns side by side score lowest — grammatically allowed but structurally weak.
 */
const GRAMMAR_QUALITY: Partial<Record<PhraseType, Partial<Record<PhraseType, number>>>> = {
  prep_phrase:     { standalone_noun: 20, noun_phrase: 16, compound: 12 },
  verb_phrase:     { standalone_noun: 20, noun_phrase: 16, adjective: 14, compound: 12 },
  imperative:      { standalone_noun: 20, noun_phrase: 16, verb_phrase: 12, compound: 12 },
  adjective:       { standalone_noun: 20, noun_phrase: 16 },
  noun_phrase:     { standalone_noun: 12, verb_phrase: 10 },
  compound:        { standalone_noun: 10, noun_phrase: 10, verb_phrase: 10 },
  standalone_noun: { noun_phrase: 8,      standalone_noun: 4, compound: 6, verb_phrase: 10 },
};

export function scoreGrammarQuality(prefixType: PhraseType, suffixType: PhraseType): number {
  return GRAMMAR_QUALITY[prefixType]?.[suffixType] ?? 0;
}

// ---------------------------------------------------------------------------
// Composite scorer
// ---------------------------------------------------------------------------

export interface ScoreBreakdown {
  recognizability: number;
  cadence: number;
  tonal_contrast: number;
  length_penalty: number;
  grammar_quality: number;
  total: number;
}

export interface ScoreInput {
  prefixPopularity: number;
  suffixPopularity: number;
  prefixFame: number;
  suffixFame: number;
  prefixMood: Mood;
  suffixMood: Mood;
  prefixPhraseType: PhraseType;
  suffixPhraseType: PhraseType;
  totalSyllables: number;
  wordCount: number;
}

export function scoreCombo(input: ScoreInput): ScoreBreakdown {
  const recognizability = scoreRecognizability(
    input.prefixPopularity,
    input.suffixPopularity,
    input.prefixFame,
    input.suffixFame
  );
  const cadence = scoreCadence(input.totalSyllables);
  const tonal_contrast = scoreTonalContrast(input.prefixMood, input.suffixMood);
  const length_penalty = scoreLengthPenalty(input.wordCount);
  const grammar_quality = scoreGrammarQuality(input.prefixPhraseType, input.suffixPhraseType);

  const total = Math.max(
    0,
    recognizability + cadence + tonal_contrast + length_penalty + grammar_quality
  );

  return { recognizability, cadence, tonal_contrast, length_penalty, grammar_quality, total };
}
