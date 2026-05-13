/**
 * Syllable counting for English words.
 *
 * Uses a vowel-group algorithm with common correction rules.
 * Accurate enough for cadence scoring; no dictionary lookup needed.
 */

// Words where the algorithm fails — manually correct them
const EXCEPTIONS: Record<string, number> = {
  the: 1, a: 1, an: 1, i: 1,
  // Musical vocabulary likely to appear in titles
  fire: 2, desire: 3, empire: 3, entire: 3, vampire: 3,
  heaven: 2, seven: 2, even: 2, given: 2, driven: 2,
  every: 3, everything: 4, everyone: 3, everywhere: 3,
  children: 2, golden: 2, chosen: 2, broken: 2, stolen: 2, frozen: 2,
  iron: 2, lion: 2, diamond: 3, riot: 3, quiet: 2,
  real: 1, deal: 1, feel: 1, heal: 1, seal: 1, steal: 1, reveal: 2,
  prayer: 2, player: 2, layer: 2, mayor: 2, swear: 1,
  power: 2, tower: 2, flower: 2, shower: 2, hour: 1, our: 1,
  through: 1, though: 1, thought: 1, brought: 1, ought: 1, fought: 1,
  breathe: 1, soothe: 1, loathe: 1,
  poem: 2, poet: 2, goes: 1, does: 1, done: 1, none: 1, one: 1, two: 1,
  are: 1, were: 1, there: 1, here: 1, where: 1,
  people: 2, evil: 2, angel: 2, devil: 2, metal: 2, tunnel: 2,
  sandman: 2, superman: 3, batman: 2,
};

/** Count syllables in a single word. */
export function countSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 2) return 1;

  if (EXCEPTIONS[w] !== undefined) return EXCEPTIONS[w];

  let count = 0;
  let prevWasVowel = false;

  for (let i = 0; i < w.length; i++) {
    const isVowel = /[aeiouy]/.test(w[i]);
    if (isVowel && !prevWasVowel) count++;
    prevWasVowel = isVowel;
  }

  // Silent -e at end: "fade", "make", "love" (not "the", "she", "be")
  if (w.endsWith('e') && !w.endsWith('le') && !w.endsWith('ee') && !w.endsWith('oe') && count > 1) {
    count--;
  }

  // -ed ending: "faded" (2), "moved" (1)
  if (w.endsWith('ed') && w.length > 3) {
    const stem = w.slice(0, -2);
    if (/[^td]$/.test(stem)) count--;
  }

  // -es ending: "loves" (1), "faces" (2)
  if (w.endsWith('es') && w.length > 3) {
    const stem = w.slice(0, -2);
    if (!/[sxz]$/.test(stem) && !stem.endsWith('ch') && !stem.endsWith('sh')) {
      count--;
    }
  }

  return Math.max(1, count);
}

/** Count syllables in a multi-word phrase. */
export function countPhraseSyllables(phrase: string): number {
  return phrase
    .split(/\s+/)
    .filter(Boolean)
    .reduce((sum, word) => sum + countSyllables(word), 0);
}
