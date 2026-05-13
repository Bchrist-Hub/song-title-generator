/**
 * LLM-assisted title parser — Stage 2 of the fragment parsing pipeline.
 *
 * Sends batches of song titles to Claude Haiku and gets back linguistically
 * accurate fragments with per-fragment mood tagging. Results are merged with
 * the rule-based pass: LLM wins on phrase_type and mood; the whole-title
 * compound fragment is always preserved from the rule-based pass.
 *
 * Requires ANTHROPIC_API_KEY in the environment.
 * Cost estimate: ~$0.15 per 500 titles (one-time, at import time).
 */

import Anthropic from "@anthropic-ai/sdk";
import type { ParsedFragment, Mood, PhraseType, Position } from "@song-gen/shared";
import { countPhraseSyllables } from "./syllables.js";
import { parseTitleRuleBased } from "./parse.js";

// Words that must never start a suffix — applied as a safety net on LLM output
const SUFFIX_BLOCK_STARTS = new Set([
  "but", "and", "or", "nor", "yet", "so",
  "else", "though", "although", "because", "since", "unless", "while", "whereas",
  "my", "your", "his", "her", "its", "our", "their",
]);

// Single words that are too weak/grammatically awkward to end a mashup title
const SINGLE_WORD_NON_SUFFIX = new Set([
  "i", "me", "you", "u", "we", "us", "it", "they", "them",
  "be", "am", "are", "is", "was", "were", "do", "does",
  "off", "on", "up", "down", "back", "away", "out", "here", "there",
  "now", "then", "again", "forever", "together", "always", "never", "just", "well",
  "numb", "dry", "easy", "good", "gone", "high", "enough", "steady", "true",
]);

// Last words that signal a truncated/incomplete prefix fragment
const HANGING_TAIL_WORDS = new Set([
  "a", "an", "the",                                      // articles
  "i", "we", "he", "she", "they", "u",                   // subject pronouns
  "my", "your", "his", "her", "its", "our", "their",     // possessives
  "what", "which", "who", "that",                        // relative pronouns
]);

/** Strip structural errors from LLM-produced fragments. */
function sanitizeLLMFragments(frags: ParsedFragment[]): ParsedFragment[] {
  return frags.map((f) => {
    const words = f.text.trim().split(/\s+/);
    const firstWord = words[0]!.toLowerCase();
    const lastWord  = words[words.length - 1]!.toLowerCase().replace(/[^a-z]/g, "");
    const lastChar  = f.text.trimEnd().slice(-1);

    // Drop word stubs ending in a hyphen (e.g. "Anti-" from "Anti-Hero")
    if (lastChar === "-") return null as unknown as ParsedFragment;

    // Truncated prefix: last word is a hanging article/pronoun ("Around the World in a")
    if (f.can_start && words.length > 2 && HANGING_TAIL_WORDS.has(lastWord)) {
      if (f.can_end) return { ...f, can_start: false };
      return null as unknown as ParsedFragment;
    }

    // Suffix starting with a blocked word: flip it to prefix-only or discard
    if (f.can_end && SUFFIX_BLOCK_STARTS.has(firstWord)) {
      if (f.can_start) return { ...f, can_end: false };
      return null as unknown as ParsedFragment;
    }

    // Single-word suffix that is a weak function word: remove can_end
    if (f.can_end && words.length === 1 && SINGLE_WORD_NON_SUFFIX.has(firstWord)) {
      if (f.can_start) return { ...f, can_end: false };
      return null as unknown as ParsedFragment;
    }

    // Compound longer than 2 words should not be can_end (Rule A)
    if (f.phrase_type === "compound" && f.can_end && words.length > 2) {
      return { ...f, can_end: false };
    }

    return f;
  }).filter((f): f is ParsedFragment => f !== null && (f.can_start || f.can_end));
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ANTHROPIC_MODEL  = "claude-haiku-4-5-20251001";
const TOGETHER_MODEL   = "meta-llama/Llama-3.3-70B-Instruct-Turbo";
const TOGETHER_BASE    = "https://api.together.xyz/v1/chat/completions";
const BATCH_SIZE = 30; // smaller batches — open-source models handle less context reliably
const INTER_BATCH_DELAY_MS = 500;

const VALID_POSITIONS = new Set<string>(["prefix", "core", "suffix"]);
const VALID_PHRASE_TYPES = new Set<string>([
  "noun_phrase", "verb_phrase", "prep_phrase",
  "imperative", "adjective", "standalone_noun", "compound",
]);
const VALID_MOODS = new Set<string>([
  "dark", "romantic", "aggressive", "whimsical",
  "melancholic", "upbeat", "rebellious",
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LLMParseInput {
  title: string;
  artistName: string;
  defaultMood: Mood;
}



// ---------------------------------------------------------------------------
// Tool definition — forces structured JSON output
// ---------------------------------------------------------------------------

// Shared schema for fragment results
const FRAGMENT_SCHEMA = {
  type: "object" as const,
  required: ["results"],
  properties: {
    results: {
      type: "array",
      items: {
        type: "object",
        required: ["title", "fragments"],
        properties: {
          title: { type: "string" },
          fragments: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              required: ["text", "position", "phrase_type", "mood", "can_start", "can_end"],
              properties: {
                text:        { type: "string" },
                position:    { type: "string", enum: ["prefix", "core", "suffix"] },
                phrase_type: {
                  type: "string",
                  enum: ["noun_phrase", "verb_phrase", "prep_phrase", "imperative",
                         "adjective", "standalone_noun", "compound"],
                },
                mood: {
                  type: "string",
                  enum: ["dark", "romantic", "aggressive", "whimsical",
                         "melancholic", "upbeat", "rebellious"],
                },
                can_start: { type: "boolean" },
                can_end:   { type: "boolean" },
              },
            },
          },
        },
      },
    },
  },
};

// Anthropic tool format
const PARSE_TOOL: Anthropic.Tool = {
  name: "return_fragments",
  description: "Return parsed fragments for each provided song title.",
  input_schema: FRAGMENT_SCHEMA,
};

// OpenAI-compatible tool format (Together AI)
const PARSE_TOOL_OPENAI = {
  type: "function",
  function: {
    name: "return_fragments",
    description: "Return parsed fragments for each provided song title.",
    parameters: FRAGMENT_SCHEMA,
  },
};

const SYSTEM_PROMPT = `You are a linguistic parser for a song title mashup generator.

Goal: parse song titles into reusable fragments that combine across artists to create funny hybrid titles.

Good hybrid examples (showing why splits matter):
- "Master of Purple Rain"    → "Master of" (Metallica) + "Purple Rain" (Prince)
- "Smells Like Bad Romance"  → "Smells Like" (Nirvana) + "Bad Romance" (Lady Gaga)
- "Let It Sandman"           → "Let It" (Beatles) + "Sandman" (Metallica)
- "Enter Thriller"           → "Enter" (Metallica) + "Thriller" (Michael Jackson)
- "Destroy Anti-Hero"        → "Destroy" (Metallica) + "Anti-Hero" (Taylor Swift)

For each title produce 2–4 fragments. Rules:
1. Include the full title as a compound ONLY if it is 1–2 words. Longer compounds make awkward mashup halves.
2. Find the most natural structural split into a prefix and suffix.
3. A prefix (can_start=true, can_end=false) opens a hybrid title.
4. A suffix (can_start=false, can_end=true) closes a hybrid title.

PHRASE TYPES:
- prep_phrase      ends with a preposition:   "Master of"  "Stairway to"  "Ring of"
- verb_phrase      verb needing an object:    "Smells Like"  "Destroy"  "Cry"  "Dance"
- imperative       command + next word:       "Enter"  "Let It"  "Don't Stop"  "Shake It"
- noun_phrase      multi-word noun group:     "Teen Spirit"  "Purple Rain"  "The Night"
- adjective        single modifier word:      "Bad"  "Black"  "Wild"  "Paranoid"
- standalone_noun  single noun (not a verb):  "Sandman"  "Heaven"  "Thunder"  "Fire"
- compound         best as a whole unit:      "Hey Jude"  "Black Dog"  (1–2 words only)

CRITICAL VERB RULE — this is the most important rule:
A bare verb that ends a title (Destroy in "Seek and Destroy", Cry in "When Doves Cry",
Dance in "Just Dance", Run in a title where it reads as an action) is a verb_phrase PREFIX,
not a suffix. It STARTS a mashup ("Destroy Battery", "Cry Unforgiven"), never ends one.
Set can_start=true, can_end=false for these verb_phrase fragments.
Distinguish carefully: "Run" in "The Long Run" is a NOUN (standalone_noun suffix).
"Run" in "Run to the Hills" is a verb leading a command (imperative prefix).

SUFFIX RULES — never produce a suffix (can_end=true) that:
- Starts with a conjunction or dependent adverb: but, and, or, nor, else, though, because, while
- Starts with a possessive pronoun: my, your, his, her, its, our, their
- Starts with a subject pronoun alone: I, we, they
- Is a bare preposition or conjunction as a whole word

2-WORD IMPERATIVE+PRONOUN titles ("Hold Me", "Drain You", "Shake It"):
Set can_end=false on the compound — these read as commands, not noun phrases, so
"Hero of Hold Me" should not be possible. They can only be prefixes.

MOODS:
dark | aggressive | rebellious | melancholic | romantic | upbeat | whimsical

Assign mood based on the fragment's own feel, not just the artist's genre.
"Purple Rain" → romantic. "Enter" → aggressive. "Yesterday" → melancholic.
"Destroy" → aggressive. "Dance" → upbeat.

can_start / can_end summary:
- prefix fragments:   can_start=true,  can_end=false
- suffix fragments:   can_start=false, can_end=true
- compound (1–2 wds): can_start=true, can_end=true
- verb_phrase (bare verb): can_start=true, can_end=false`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function buildUserMessage(batch: LLMParseInput[]): string {
  const lines = batch.map(
    (inp, i) =>
      `${i + 1}. "${inp.title}" — ${inp.artistName} (mood: ${inp.defaultMood})`
  );
  return `Parse these ${batch.length} song titles into combinable fragments:\n\n${lines.join("\n")}`;
}

function validateRawFragment(
  raw: unknown,
  originalTitle: string
): ParsedFragment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;

  if (typeof r.text !== "string" || !r.text.trim()) return null;
  if (!VALID_POSITIONS.has(r.position as string)) return null;
  if (!VALID_PHRASE_TYPES.has(r.phrase_type as string)) return null;
  if (!VALID_MOODS.has(r.mood as string)) return null;
  if (typeof r.can_start !== "boolean") return null;
  if (typeof r.can_end !== "boolean") return null;
  // A fragment that can neither start nor end is useless
  if (!r.can_start && !r.can_end) return null;

  return {
    text: (r.text as string).trim(),
    position: r.position as Position,
    phrase_type: r.phrase_type as PhraseType,
    mood: r.mood as Mood,
    can_start: r.can_start as boolean,
    can_end: r.can_end as boolean,
    syllable_count: countPhraseSyllables((r.text as string).trim()),
    original_title: originalTitle,
  };
}

/** Ensure a compound fragment is present, but only for short titles (≤2 words). */
function ensureCompound(
  frags: ParsedFragment[],
  title: string,
  defaultMood: Mood
): ParsedFragment[] {
  const wordCount = title.trim().split(/\s+/).length;
  if (wordCount > 2) return frags; // long compounds make awkward mashup halves

  const hasCompound = frags.some(
    (f) => f.phrase_type === "compound" && f.can_start && f.can_end
  );
  if (hasCompound) return frags;
  return [
    ...frags,
    {
      text: title,
      position: "core",
      phrase_type: "compound",
      mood: defaultMood,
      can_start: true,
      can_end: true,
      syllable_count: countPhraseSyllables(title),
      original_title: title,
    },
  ];
}

/** Extract and validate results array from a raw tool payload (any provider). */
function extractResults(
  rawPayload: unknown,
  batch: LLMParseInput[],
  out: Map<string, ParsedFragment[]>
): void {
  const payload = rawPayload as { results?: unknown[] };
  for (const raw of payload.results ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const title = typeof r.title === "string" ? r.title : null;
    if (!title) continue;
    const inp = batch.find((b) => b.title === title);
    if (!inp) continue;
    const rawFragments = Array.isArray(r.fragments) ? r.fragments : [];
    const valid = rawFragments
      .map((f) => validateRawFragment(f, title))
      .filter((f): f is ParsedFragment => f !== null);
    if (valid.length === 0) continue;
    out.set(title, ensureCompound(sanitizeLLMFragments(valid), title, inp.defaultMood));
  }
}

/** Process a single batch via Together AI (OpenAI-compatible endpoint). */
async function processBatchTogether(
  apiKey: string,
  batch: LLMParseInput[],
  verbose: boolean
): Promise<Map<string, ParsedFragment[]>> {
  const result = new Map<string, ParsedFragment[]>();

  let raw: Response;
  try {
    raw = await fetch(TOGETHER_BASE, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: TOGETHER_MODEL,
        max_tokens: 4096,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user",   content: buildUserMessage(batch) },
        ],
        tools: [PARSE_TOOL_OPENAI],
        tool_choice: { type: "function", function: { name: "return_fragments" } },
      }),
    });
  } catch (err) {
    console.error("  Together batch network error:", (err as Error).message);
    return result;
  }

  if (!raw.ok) {
    console.error(`  Together API error ${raw.status}: ${await raw.text()}`);
    return result;
  }

  const json = await raw.json() as {
    choices?: Array<{ message?: { tool_calls?: Array<{ function?: { arguments?: string } }> } }>;
  };

  const argsStr = json.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;
  if (!argsStr) {
    console.error("  Together returned no tool_call arguments");
    return result;
  }

  try {
    extractResults(JSON.parse(argsStr), batch, result);
  } catch (err) {
    console.error("  Together arguments JSON parse error:", (err as Error).message);
  }

  if (verbose) {
    for (const [title, frags] of result) {
      console.log(`    "${title}" → ${frags.length} fragments`);
    }
  }

  return result;
}

/** Process a single batch via the Anthropic Haiku API. Returns map of title → fragments. */
async function processBatch(
  client: Anthropic,
  batch: LLMParseInput[],
  verbose: boolean
): Promise<Map<string, ParsedFragment[]>> {
  const result = new Map<string, ParsedFragment[]>();

  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model: ANTHROPIC_MODEL,
      max_tokens: 4096,
      system: SYSTEM_PROMPT,
      tools: [PARSE_TOOL],
      tool_choice: { type: "tool", name: "return_fragments" },
      messages: [{ role: "user", content: buildUserMessage(batch) }],
    });
  } catch (err) {
    console.error("  LLM batch API error:", (err as Error).message);
    return result; // empty → caller falls back to rule-based
  }

  // Extract tool_use block
  const toolBlock = response.content.find((b) => b.type === "tool_use");
  if (!toolBlock || toolBlock.type !== "tool_use") {
    console.error("  LLM returned no tool_use block");
    return result;
  }

  extractResults(toolBlock.input, batch, result);

  if (verbose) {
    for (const [title, frags] of result) {
      console.log(`    "${title}" → ${frags.length} fragments`);
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Main exports
// ---------------------------------------------------------------------------

/**
 * Parse an array of song titles using Claude Haiku.
 *
 * Returns a Map from title string to its LLM-parsed fragments.
 * Titles that fail LLM parsing are absent from the map; callers should
 * fall back to rule-based fragments for those.
 */
export async function parseTitlesWithLLM(
  inputs: LLMParseInput[],
  options: { verbose?: boolean } = {}
): Promise<Map<string, ParsedFragment[]>> {
  const togetherKey   = process.env.TOGETHER_API_KEY;
  const anthropicKey  = process.env.ANTHROPIC_API_KEY;
  const verbose       = options.verbose ?? false;

  const useProvider = togetherKey ? "together" : anthropicKey ? "anthropic" : null;
  if (!useProvider) throw new Error("Set TOGETHER_API_KEY or ANTHROPIC_API_KEY");

  const anthropicClient = useProvider === "anthropic"
    ? new Anthropic({ apiKey: anthropicKey! })
    : null;

  const allResults = new Map<string, ParsedFragment[]>();

  const batches: LLMParseInput[][] = [];
  for (let i = 0; i < inputs.length; i += BATCH_SIZE) {
    batches.push(inputs.slice(i, i + BATCH_SIZE));
  }

  console.log(`LLM parsing ${inputs.length} titles via ${useProvider} in ${batches.length} batch(es)…`);

  for (let i = 0; i < batches.length; i++) {
    if (verbose) console.log(`  Batch ${i + 1}/${batches.length}…`);
    const batchResult = useProvider === "together"
      ? await processBatchTogether(togetherKey!, batches[i]!, verbose)
      : await processBatch(anthropicClient!, batches[i]!, verbose);
    for (const [title, frags] of batchResult) {
      allResults.set(title, frags);
    }
    if (i < batches.length - 1) await sleep(INTER_BATCH_DELAY_MS);
  }

  const coverage = ((allResults.size / inputs.length) * 100).toFixed(1);
  console.log(`LLM parsed ${allResults.size}/${inputs.length} titles (${coverage}% coverage)`);

  return allResults;
}

/**
 * Merge rule-based and LLM fragments for a single title.
 *
 * LLM wins overall; rule-based compound fragment is preserved as fallback
 * if the LLM didn't return one.
 */
export function mergeParsedFragments(
  title: string,
  ruleFragments: ParsedFragment[],
  llmFragments: ParsedFragment[] | undefined,
  defaultMood: Mood
): ParsedFragment[] {
  if (!llmFragments || llmFragments.length === 0) {
    return ruleFragments;
  }
  return ensureCompound(llmFragments, title, defaultMood);
}

/**
 * Convenience: run both rule-based and LLM parsing for a batch of titles,
 * returning the best fragments for each.
 *
 * If ANTHROPIC_API_KEY is absent, silently falls back to rule-based only.
 */
export async function parseAllTitles(
  inputs: LLMParseInput[],
  options: { verbose?: boolean } = {}
): Promise<Map<string, ParsedFragment[]>> {
  // Rule-based pass (always)
  const ruleMap = new Map<string, ParsedFragment[]>();
  for (const inp of inputs) {
    ruleMap.set(inp.title, parseTitleRuleBased(inp.title, inp.defaultMood));
  }

  // LLM pass (optional)
  let llmMap = new Map<string, ParsedFragment[]>();
  if (process.env.TOGETHER_API_KEY || process.env.ANTHROPIC_API_KEY) {
    try {
      llmMap = await parseTitlesWithLLM(inputs, options);
    } catch (err) {
      console.warn("LLM parsing failed, using rule-based only:", (err as Error).message);
    }
  } else {
    console.log("No LLM API key set — using rule-based parsing only.");
  }

  // Merge
  const merged = new Map<string, ParsedFragment[]>();
  for (const inp of inputs) {
    merged.set(
      inp.title,
      mergeParsedFragments(
        inp.title,
        ruleMap.get(inp.title)!,
        llmMap.get(inp.title),
        inp.defaultMood
      )
    );
  }

  return merged;
}
