/**
 * Seed data importer — reads seed.json and populates the DB with artists,
 * songs, and parsed fragments.
 *
 * Fragment parsing is either rule-based (default) or LLM-assisted (--llm flag).
 * The map key is `${artistSlug}::${songTitle}` to handle titles that appear
 * under multiple artists (e.g. "Changes" by both Bowie and Tupac).
 */

import { readFileSync } from "fs";
import type { Database } from "sql.js";
import type { SeedData, ParsedFragment } from "@song-gen/shared";
import { parseTitleRuleBased } from "./parse.js";
import { parseAllTitles, type LLMParseInput } from "./parse-llm.js";

export interface ImportStats {
  artists:   number;
  songs:     number;
  fragments: number;
}

export async function importFromSeed(
  db: Database,
  seedPath: string,
  options: { useLLM?: boolean; verbose?: boolean } = {}
): Promise<ImportStats> {
  const seed: SeedData = JSON.parse(readFileSync(seedPath, "utf8"));
  const stats: ImportStats = { artists: 0, songs: 0, fragments: 0 };

  // ── Step A: insert artists ──────────────────────────────────────────────

  db.run("BEGIN TRANSACTION");

  const artistStmt = db.prepare(`
    INSERT OR IGNORE INTO artists (name, slug, genre, era, mood, fame_score)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const artist of seed.artists) {
    artistStmt.run([
      artist.name, artist.slug, artist.genre,
      artist.era, artist.mood, artist.fame_score,
    ]);
    stats.artists++;
  }
  artistStmt.free();
  db.run("COMMIT");

  // Build slug → DB id map
  const artistIdMap = new Map<string, number>();
  const artistRows = db.exec("SELECT id, slug FROM artists");
  for (const [id, slug] of artistRows[0]?.values ?? []) {
    artistIdMap.set(String(slug), Number(id));
  }

  // ── Step B: insert songs ────────────────────────────────────────────────

  db.run("BEGIN TRANSACTION");

  const songStmt = db.prepare(`
    INSERT OR IGNORE INTO songs (artist_id, title, popularity)
    VALUES (?, ?, ?)
  `);
  for (const artist of seed.artists) {
    const artistId = artistIdMap.get(artist.slug);
    if (artistId === undefined) continue;
    for (const song of artist.songs) {
      songStmt.run([artistId, song.title, song.popularity]);
      stats.songs++;
    }
  }
  songStmt.free();
  db.run("COMMIT");

  // Build `${artistSlug}::${title}` → DB id map
  const songIdMap = new Map<string, number>();
  const songRows = db.exec(`
    SELECT s.id, a.slug, s.title
    FROM songs s JOIN artists a ON s.artist_id = a.id
  `);
  for (const [id, slug, title] of songRows[0]?.values ?? []) {
    songIdMap.set(`${slug}::${title}`, Number(id));
  }

  // ── Step C: parse titles ────────────────────────────────────────────────

  // Fragment map keyed by `${artistSlug}::${title}`
  const fragmentMap = new Map<string, ParsedFragment[]>();

  if (options.useLLM) {
    const llmInputs: LLMParseInput[] = seed.artists.flatMap((artist) =>
      artist.songs.map((song) => ({
        title:       song.title,
        artistName:  artist.name,
        defaultMood: artist.mood,
      }))
    );

    const llmResult = await parseAllTitles(llmInputs, { verbose: options.verbose });

    // Assign to per-artist keys; fall back to rule-based if LLM missed a title
    for (const artist of seed.artists) {
      for (const song of artist.songs) {
        const key   = `${artist.slug}::${song.title}`;
        const frags = llmResult.get(song.title) ?? parseTitleRuleBased(song.title, artist.mood);
        fragmentMap.set(key, frags);
      }
    }
  } else {
    for (const artist of seed.artists) {
      for (const song of artist.songs) {
        const key = `${artist.slug}::${song.title}`;
        fragmentMap.set(key, parseTitleRuleBased(song.title, artist.mood));
      }
    }
  }

  // ── Step D: insert fragments ────────────────────────────────────────────

  db.run("BEGIN TRANSACTION");

  const fragStmt = db.prepare(`
    INSERT INTO fragments
      (song_id, text, position, phrase_type, mood, syllable_count, can_start, can_end, original_title)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const artist of seed.artists) {
    for (const song of artist.songs) {
      const key    = `${artist.slug}::${song.title}`;
      const songId = songIdMap.get(key);
      if (songId === undefined) {
        console.warn(`  Warning: missing song_id for ${artist.name} — ${song.title}`);
        continue;
      }

      const frags = fragmentMap.get(key) ?? [];
      for (const frag of frags) {
        fragStmt.run([
          songId,
          frag.text,
          frag.position,
          frag.phrase_type,
          frag.mood,
          frag.syllable_count,
          frag.can_start ? 1 : 0,
          frag.can_end   ? 1 : 0,
          frag.original_title,
        ]);
        stats.fragments++;
      }
    }
  }

  fragStmt.free();
  db.run("COMMIT");

  return stats;
}
