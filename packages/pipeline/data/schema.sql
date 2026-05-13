-- Song Title Generator — Database Schema
-- Run by the pipeline to initialise database.sqlite from scratch.
-- All CREATE statements use IF NOT EXISTS so this is safe to re-run.

PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- Artists and their metadata
CREATE TABLE IF NOT EXISTS artists (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  slug       TEXT    NOT NULL UNIQUE,
  genre      TEXT    NOT NULL,   -- rock | metal | pop | hip-hop | r-and-b | country | electronic | classical | reggae | punk | folk | jazz | other
  era        TEXT    NOT NULL,   -- 60s | 70s | 80s | 90s | 2000s | 2010s | 2020s
  mood       TEXT    NOT NULL,   -- dark | romantic | aggressive | whimsical | melancholic | upbeat | rebellious
  fame_score INTEGER NOT NULL    -- 1-10, editorial rating of cultural recognisability
);

-- Original complete song titles
CREATE TABLE IF NOT EXISTS songs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  artist_id  INTEGER NOT NULL REFERENCES artists(id),
  title      TEXT    NOT NULL,
  popularity INTEGER NOT NULL DEFAULT 50,  -- 0-100, Spotify score or editorial estimate
  UNIQUE (artist_id, title)
);

-- Pre-parsed title fragments — the core ingredient table
CREATE TABLE IF NOT EXISTS fragments (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id        INTEGER NOT NULL REFERENCES songs(id),
  text           TEXT    NOT NULL,
  position       TEXT    NOT NULL,  -- prefix | core | suffix
  phrase_type    TEXT    NOT NULL,  -- noun_phrase | verb_phrase | prep_phrase | imperative | adjective | standalone_noun | compound
  mood           TEXT,              -- dark | romantic | aggressive | whimsical | melancholic | upbeat | rebellious
  syllable_count INTEGER NOT NULL DEFAULT 0,
  can_start      INTEGER NOT NULL DEFAULT 0,  -- 1 = can begin a hybrid title
  can_end        INTEGER NOT NULL DEFAULT 0,  -- 1 = can end a hybrid title
  original_title TEXT    NOT NULL             -- denormalised source title for debugging
);

-- Pre-computed hybrid titles, scored and ready to serve
-- Fully denormalised: the API can answer every query with a single SELECT, no joins.
CREATE TABLE IF NOT EXISTS combinations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  prefix_id         INTEGER NOT NULL REFERENCES fragments(id),
  suffix_id         INTEGER NOT NULL REFERENCES fragments(id),
  text              TEXT    NOT NULL,  -- "Master of Purple Rain"
  score             REAL    NOT NULL,  -- composite 0-100

  -- Filtering columns (indexed)
  prefix_artist_id  INTEGER NOT NULL,
  suffix_artist_id  INTEGER NOT NULL,
  prefix_genre      TEXT    NOT NULL,
  suffix_genre      TEXT    NOT NULL,

  -- Display columns (denormalised to avoid joins at query time)
  prefix_text       TEXT    NOT NULL,  -- "Master of"
  prefix_song       TEXT    NOT NULL,  -- "Master of Puppets"
  prefix_artist     TEXT    NOT NULL,  -- "Metallica"
  prefix_artist_slug TEXT   NOT NULL,  -- "metallica"
  suffix_text       TEXT    NOT NULL,  -- "Purple Rain"
  suffix_song       TEXT    NOT NULL,  -- "Purple Rain"
  suffix_artist     TEXT    NOT NULL,  -- "Prince"
  suffix_artist_slug TEXT   NOT NULL,  -- "prince"

  UNIQUE (prefix_id, suffix_id)
);

-- Blocklist for content filtering (regex patterns or exact strings)
CREATE TABLE IF NOT EXISTS blocked_patterns (
  pattern TEXT PRIMARY KEY
);

-- Indexes for fast generation queries
CREATE INDEX IF NOT EXISTS idx_combinations_score
  ON combinations (score DESC);

CREATE INDEX IF NOT EXISTS idx_combinations_prefix_artist
  ON combinations (prefix_artist_id);

CREATE INDEX IF NOT EXISTS idx_combinations_suffix_artist
  ON combinations (suffix_artist_id);

CREATE INDEX IF NOT EXISTS idx_combinations_both_artists
  ON combinations (prefix_artist_id, suffix_artist_id);

CREATE INDEX IF NOT EXISTS idx_combinations_genres
  ON combinations (prefix_genre, suffix_genre);

CREATE INDEX IF NOT EXISTS idx_combinations_score_genre
  ON combinations (score DESC, prefix_genre, suffix_genre);

CREATE INDEX IF NOT EXISTS idx_fragments_can_start
  ON fragments (can_start, phrase_type);

CREATE INDEX IF NOT EXISTS idx_fragments_can_end
  ON fragments (can_end, phrase_type);
