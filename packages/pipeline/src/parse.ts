/**
 * Rule-based title parser — Stage 1 of the fragment parsing pipeline.
 *
 * For each song title, produces one or more ParsedFragment objects that can
 * serve as the prefix or suffix of a hybrid title. Handles ~70% of titles
 * correctly; the LLM pass (parse-llm.ts) overrides/augments the rest.
 *
 * Strategies applied in order (first match wins for splits, compound always added):
 *   0. Single-word titles → standalone_noun
 *   1. Preposition split  → prep_phrase/verb_phrase prefix + noun suffix
 *   2. Imperative split   → imperative prefix + noun/verb suffix
 *   3. Two-word split     → adjective prefix + standalone_noun suffix
 *   4. Long-title split   → first-two-words prefix + last-word suffix
 */

import type { ParsedFragment, Mood, PhraseType, Position } from "@song-gen/shared";
import { countPhraseSyllables } from "./syllables.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Ordered: longer prepositions first so "into" matches before "in"
const SPLIT_PREPOSITIONS = [
  "into", "through", "without", "around", "across", "against", "between",
  "beyond", "before", "behind", "beneath", "beside", "during", "inside",
  "outside", "toward", "toward", "underneath", "within", "upon",
  "of", "in", "on", "for", "to", "as", "like", "with", "at", "from",
  "over", "under", "about", "after", "by", "near", "past", "since", "up",
];

// Single-word song titles that are adjectives — classify as `adjective` so they
// can only be prefixes (can_start=true, can_end=false), not suffixes.
// e.g. "Frozen Battery" ✓  but not "Battery Frozen"
const ADJECTIVE_WORDS = new Set([
  "beautiful", "frozen", "fearless", "speechless", "enchanted", "delicate",
  "overjoyed", "precious", "shallow", "lucky", "paranoid", "numb", "dumb",
  "bad", "red", "free", "wild", "crazy", "strange", "lonesome", "holy",
  "divine", "eternal", "immortal", "dark", "bright", "silent", "empty",
  "faithful", "graceful", "restless", "breathless", "helpless", "hopeless",
  "careless", "fearless", "reckless", "wasted", "broken", "twisted",
]);

// Words that should NEVER be a standalone suffix fragment — pronouns, auxiliary
// verbs, directional adverbs, adjectives that end sentences but don't work as
// mashup-title conclusions.
const NON_SUFFIX_WORDS = new Set([
  // Pronouns
  "i", "me", "you", "u", "we", "us", "it", "they", "them", "cha",
  // Auxiliary verbs
  "be", "am", "are", "is", "was", "were", "do", "does",
  // Particles / directional adverbs
  "off", "on", "up", "down", "back", "away", "out", "here", "there",
  // Temporal / manner adverbs
  "now", "then", "again", "forever", "together", "always", "never", "just", "well",
  // Adjectives that commonly close sentences but make bad mashup endings
  "numb", "dry", "easy", "crazy", "true", "good", "gone", "high", "enough", "steady",
  // Bare verbs extracted as last words
  "know", "feel", "fly", "live", "roam", "preach", "want", "weeps", "tolls",
  // Gibberish fragments
  "ga",
]);

const IMPERATIVE_VERBS = new Set([
  "let", "give", "take", "come", "go", "run", "shake", "stop", "turn",
  "walk", "keep", "hold", "make", "break", "help", "heal", "paint", "start",
  "rock", "feel", "do", "get", "find", "show", "bring", "send", "tell",
  "call", "ride", "enter", "seek", "fade", "wish", "want", "hear", "lose",
  "love", "live", "fly", "stand", "fight", "rise", "fall", "burn", "shine",
  "wake", "dream", "cry", "die", "kill", "save", "reach", "touch", "move",
  "dance", "sing", "play", "stay", "leave", "breathe", "follow", "forget",
  "remember", "believe", "imagine", "push", "pull", "jump", "climb", "swim",
  "drive", "carry", "catch", "throw", "hit", "see", "look", "watch", "listen",
  "speak", "write", "count", "bang", "knock", "open", "close", "read",
  "choose", "try", "dare", "fear", "trust", "wait", "roll", "born", "draw",
  "pick", "drop", "hang", "lay", "set", "put", "stir", "bend", "blend",
  "beat", "bang", "sail", "ride", "strike", "spread", "press", "pull",
  "destroy", "conquer", "scream", "shout", "bleed", "weep", "attack",
  "escape", "hunt", "chase", "worship", "unleash", "vanish", "ignite",
  "drain", "crush", "rule", "soar", "bloom", "fade",
]);

// Verb forms that introduce a negated imperative ("don't stop", "can't stop")
const NEGATED_PREFIXES = new Set(["don't", "dont", "can't", "cant", "won't", "wont"]);

// Articles and particles that should not be the only word in a prefix
const ARTICLES = new Set(["a", "an", "the"]);

// Subject pronouns — first-two-words noun_phrase prefix skipped when title starts with one
const SUBJECT_PRONOUNS = new Set(["i", "you", "we", "they", "he", "she", "it"]);

// Possessive pronouns — suffixes starting with these are skipped (require owning context)
const POSSESSIVE_PRONOUNS = new Set(["my", "your", "his", "her", "its", "our", "their"]);

// Object pronouns — imperative+object-pronoun 2-word compounds get can_end=false
const OBJECT_PRONOUNS = new Set(["me", "you", "us", "it", "him", "her", "them"]);

// Conjunctions and dependent adverbs that cannot open a suffix phrase
const SUFFIX_BLOCK_STARTERS = new Set([
  "but", "and", "or", "nor", "yet", "so",
  "else", "though", "although", "because", "since", "unless", "while", "whereas",
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Strip parenthetical content and normalise punctuation/whitespace. */
function cleanTitle(title: string): string {
  return title
    .replace(/\s*\(.*?\)\s*/g, " ") // remove (parentheticals)
    .replace(/[!?,.:;]+$/, "")       // trailing punctuation
    .replace(/[!?,.:;]+(\s)/g, "$1") // inline punctuation before spaces
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

function fragment(
  text: string,
  position: Position,
  phrase_type: PhraseType,
  mood: Mood,
  can_start: boolean,
  can_end: boolean,
  original_title: string
): ParsedFragment {
  return {
    text,
    position,
    phrase_type,
    mood,
    can_start,
    can_end,
    syllable_count: countPhraseSyllables(text),
    original_title,
  };
}

function dedup(frags: ParsedFragment[]): ParsedFragment[] {
  const seen = new Set<string>();
  return frags.filter((f) => {
    const key = `${f.text.toLowerCase()}|${f.can_start}|${f.can_end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Determine if a word (lowercase, stripped) is a preposition split point,
 * returning the canonical preposition string or null.
 */
function asPreposition(word: string): string | null {
  const w = word.toLowerCase().replace(/[',]$/, "");
  return SPLIT_PREPOSITIONS.includes(w) ? w : null;
}

/** Classify the prefix phrase type based on how it ends and what it starts with. */
function prefixType(prefixWords: string[], preposition: string): PhraseType {
  // "smells like", "feels like" → the preceding word reads as a verb
  if (preposition === "like") return "verb_phrase";
  // Gerund + preposition: "going to", "living for", "running from"
  if (prefixWords[0].toLowerCase().endsWith("ing")) return "verb_phrase";
  return "prep_phrase";
}

/** Classify the suffix phrase type based on word count. */
function suffixType(words: string[]): PhraseType {
  return words.length === 1 ? "standalone_noun" : "noun_phrase";
}

/** Drop a leading article from suffix words so "the Day" becomes "Day". */
function stripLeadingArticle(words: string[]): string[] {
  if (words.length > 1 && ARTICLES.has(words[0].toLowerCase())) return words.slice(1);
  return words;
}

/** True if a multi-word suffix starts with a possessive pronoun (requires owning context). */
function startsWithPossessive(words: string[]): boolean {
  return words.length > 1 && POSSESSIVE_PRONOUNS.has(words[0].toLowerCase());
}

/** True if a suffix (any length) starts with a conjunction or dependent adverb. */
function startsWithConjunction(words: string[]): boolean {
  return SUFFIX_BLOCK_STARTERS.has(words[0].toLowerCase());
}

/** True if a single word would read as a bare verb (and so should never end a phrase). */
function isBareVerb(word: string): boolean {
  const w = word.toLowerCase().replace(/[^a-z']/g, "");
  return IMPERATIVE_VERBS.has(w) || NEGATED_PREFIXES.has(w);
}

/**
 * Route a single-word last-word fragment to either a suffix (noun) or a verb_phrase prefix.
 * Verbs as the trailing word of a song title ("Destroy" in "Seek and Destroy", "Cry" in
 * "When Doves Cry") should anchor the START of a mashup, never the end — "Destroy Battery"
 * works, "Battery Destroy" doesn't.
 */
function pushTailWord(
  frags: ParsedFragment[],
  word: string,
  defaultMood: Mood,
  title: string
): void {
  const lower = word.toLowerCase();
  if (NON_SUFFIX_WORDS.has(lower)) return;
  if (isBareVerb(word)) {
    frags.push(fragment(word, "prefix", "verb_phrase", defaultMood, true, false, title));
  } else {
    frags.push(fragment(word, "suffix", "standalone_noun", defaultMood, false, true, title));
  }
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Parse a song title into combinable fragments using rule-based heuristics.
 *
 * @param title        The raw song title from seed data.
 * @param defaultMood  Artist-level mood, used as the default for all fragments.
 *                     The LLM pass will override with per-fragment moods.
 */
export function parseTitleRuleBased(
  title: string,
  defaultMood: Mood
): ParsedFragment[] {
  const cleaned = cleanTitle(title);
  if (!cleaned) return [];

  const words = tokenize(cleaned);
  const frags: ParsedFragment[] = [];

  // ── Strategy 0: single-word title ────────────────────────────────────────
  if (words.length === 1) {
    const lower = cleaned.toLowerCase().replace(/[^a-z]/g, "");
    if (SPLIT_PREPOSITIONS.includes(lower)) {
      // Pure prepositions / conjunctions as whole titles (e.g. "As", "Within")
      // can't function as either prefix or suffix in a mashup title.
      return frags;
    }
    if (ADJECTIVE_WORDS.has(lower)) {
      // Adjectives go before nouns, not after — can_end=false prevents "Battery Frozen".
      frags.push(fragment(cleaned, "core", "adjective", defaultMood, true, false, title));
    } else {
      frags.push(fragment(cleaned, "core", "standalone_noun", defaultMood, true, true, title));
    }
    return frags;
  }

  // Only add full compound for short titles — long compounds make awkward mashup halves.
  // Imperative+object-pronoun pairs ("Hold Me", "Drain You") can_end=false — they read
  // as commands, not noun phrases, so they make bad suffix halves.
  if (words.length <= 2) {
    const isImperativePronoun =
      words.length === 2 &&
      IMPERATIVE_VERBS.has(words[0].toLowerCase()) &&
      OBJECT_PRONOUNS.has(words[1].toLowerCase());
    frags.push(fragment(cleaned, "core", "compound", defaultMood, true, !isImperativePronoun, title));
  }

  // ── Strategy 1: preposition split ────────────────────────────────────────
  // Scan from index 1 (never split at position 0 or at the last word).
  for (let i = 1; i < words.length - 1; i++) {
    const prep = asPreposition(words[i]);
    if (!prep) continue;

    const prefixWords = words.slice(0, i + 1); // include the preposition
    const suffixWords = words.slice(i + 1);

    // Skip if prefix would be just an article
    if (prefixWords.length === 1 && ARTICLES.has(prefixWords[0].toLowerCase())) continue;

    const prefixText = prefixWords.join(" ");
    // Strip leading article from suffix so "the Day" → "Day", "the Sky with Diamonds" → "Sky with Diamonds"
    const strippedSuffixWords = stripLeadingArticle(suffixWords);
    const suffixText = strippedSuffixWords.join(" ");

    frags.push(fragment(prefixText, "prefix", prefixType(prefixWords, prep), defaultMood, true, false, title));

    // Single-word suffix: route via pushTailWord (verbs become prefixes, not suffixes)
    if (strippedSuffixWords.length === 1) {
      pushTailWord(frags, strippedSuffixWords[0], defaultMood, title);
    } else if (!startsWithPossessive(strippedSuffixWords) && !startsWithConjunction(strippedSuffixWords)) {
      frags.push(fragment(suffixText, "suffix", suffixType(strippedSuffixWords), defaultMood, false, true, title));
    }

    // For long suffixes also pull the last word as a standalone option (noun or verb prefix)
    if (strippedSuffixWords.length >= 3) {
      pushTailWord(frags, strippedSuffixWords[strippedSuffixWords.length - 1], defaultMood, title);
    }

    return dedup(frags); // stop at first preposition
  }

  // ── Strategy 2: imperative split ─────────────────────────────────────────
  const firstLower = words[0].toLowerCase();
  const isNegated = NEGATED_PREFIXES.has(firstLower);
  const isImperative = IMPERATIVE_VERBS.has(firstLower) || isNegated;

  if (isImperative) {
    if (words.length === 2) {
      // "Enter Sandman", "Help!"
      frags.push(fragment(words[0], "prefix", "imperative", defaultMood, true, false, title));
      pushTailWord(frags, words[1], defaultMood, title);
    } else {
      // "Let It Be", "Don't Stop Me Now", "Shake It Off"
      const prefixText = words.slice(0, 2).join(" ");
      const suffixWords = stripLeadingArticle(words.slice(2));
      const suffixText = suffixWords.join(" ");

      frags.push(fragment(prefixText, "prefix", "imperative", defaultMood, true, false, title));

      // Single-word suffix: route via pushTailWord; multi-word: add as noun_phrase (with guards)
      if (suffixWords.length === 1) {
        pushTailWord(frags, suffixWords[0], defaultMood, title);
      } else if (!startsWithPossessive(suffixWords) && !startsWithConjunction(suffixWords)) {
        frags.push(fragment(suffixText, "suffix", suffixType(suffixWords), defaultMood, false, true, title));
      }

      // Also expose the last word alone (noun → suffix, verb → verb_phrase prefix)
      const last = words[words.length - 1];
      if (last.toLowerCase() !== suffixText.toLowerCase()) {
        pushTailWord(frags, last, defaultMood, title);
      }
    }
    return dedup(frags);
  }

  // ── Strategy 3: two-word title, no preposition ───────────────────────────
  // "Purple Rain", "Dancing Queen", "Black Dog", "Hotel California"
  if (words.length === 2) {
    frags.push(fragment(words[0], "prefix", "adjective", defaultMood, true, false, title));
    pushTailWord(frags, words[1], defaultMood, title);
    return dedup(frags);
  }

  // ── Strategy 4: longer title with no clear structural split ──────────────
  // e.g. "Nothing Else Matters", "Sympathy for the Devil" (prep handled above),
  //      "A Natural Woman" (no prep), "Signed Sealed Delivered"
  // Produce: first-two-words as noun_phrase prefix + last word as suffix.
  const firstTwo = words.slice(0, 2).join(" ");
  const lastWord = words[words.length - 1];

  if (!SUBJECT_PRONOUNS.has(words[0].toLowerCase())) {
    frags.push(fragment(firstTwo, "prefix", "noun_phrase", defaultMood, true, false, title));
  }
  pushTailWord(frags, lastWord, defaultMood, title);

  // For 3-word titles also try the first word alone as an adjective prefix,
  // unless it's just an article ("a", "an", "the")
  if (words.length === 3 && !ARTICLES.has(words[0].toLowerCase())) {
    frags.push(fragment(words[0], "prefix", "adjective", defaultMood, true, false, title));
    // Middle + last as suffix noun_phrase (skip if possessive-led)
    const midLast = words.slice(1);
    if (!startsWithPossessive(midLast) && !startsWithConjunction(midLast)) {
      frags.push(fragment(midLast.join(" "), "suffix", "noun_phrase", defaultMood, false, true, title));
    }
  }

  return dedup(frags);
}

// ---------------------------------------------------------------------------
// Batch helper used by the pipeline orchestrator
// ---------------------------------------------------------------------------

export interface TitleParseInput {
  title: string;
  defaultMood: Mood;
}

export function parseTitlesRuleBased(inputs: TitleParseInput[]): ParsedFragment[][] {
  return inputs.map(({ title, defaultMood }) => parseTitleRuleBased(title, defaultMood));
}
