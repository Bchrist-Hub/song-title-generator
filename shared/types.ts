// Union types for controlled vocabulary

export type Genre =
  | "rock"
  | "metal"
  | "pop"
  | "hip-hop"
  | "r-and-b"
  | "country"
  | "electronic"
  | "classical"
  | "reggae"
  | "punk"
  | "folk"
  | "jazz"
  | "other";

export type Era = "60s" | "70s" | "80s" | "90s" | "2000s" | "2010s" | "2020s";

export type Mood =
  | "dark"
  | "romantic"
  | "aggressive"
  | "whimsical"
  | "melancholic"
  | "upbeat"
  | "rebellious";

export type PhraseType =
  | "noun_phrase"
  | "verb_phrase"
  | "prep_phrase"
  | "imperative"
  | "adjective"
  | "standalone_noun"
  | "compound";

export type Position = "prefix" | "core" | "suffix";

// Database row shapes (match SQLite schema exactly)

export interface ArtistRow {
  id: number;
  name: string;
  slug: string;
  genre: Genre;
  era: Era;
  mood: Mood;
  fame_score: number; // 1-10
}

export interface SongRow {
  id: number;
  artist_id: number;
  title: string;
  popularity: number; // 0-100
}

export interface FragmentRow {
  id: number;
  song_id: number;
  text: string;
  position: Position;
  phrase_type: PhraseType;
  mood: Mood;
  syllable_count: number;
  can_start: 0 | 1;
  can_end: 0 | 1;
  original_title: string;
}

export interface CombinationRow {
  id: number;
  prefix_id: number;
  suffix_id: number;
  text: string;
  score: number;
  prefix_artist_id: number;
  suffix_artist_id: number;
  prefix_genre: Genre;
  suffix_genre: Genre;
}

// Seed data shapes (what seed.json contains)

export interface SeedSong {
  title: string;
  popularity: number; // 0-100, editorial estimate
}

export interface SeedArtist {
  name: string;
  slug: string;
  genre: Genre;
  era: Era;
  mood: Mood;
  fame_score: number;
  songs: SeedSong[];
}

export interface SeedData {
  artists: SeedArtist[];
}

// Pipeline intermediate shapes

export interface ParsedFragment {
  text: string;
  position: Position;
  phrase_type: PhraseType;
  mood: Mood;
  can_start: boolean;
  can_end: boolean;
  syllable_count: number;
  original_title: string;
}

export interface CombinationCandidate {
  prefix: FragmentRow & { artist_id: number; genre: Genre; song_popularity: number; artist_fame: number };
  suffix: FragmentRow & { artist_id: number; genre: Genre; song_popularity: number; artist_fame: number };
  text: string;
}

export interface ScoredCombination extends CombinationCandidate {
  score: number;
  score_breakdown: {
    recognizability: number;
    semantic_collision: number;
    cadence: number;
    tonal_contrast: number;
    length_penalty: number;
  };
}

// API response shapes

export interface ArtistSummary {
  slug: string;
  name: string;
  genre: Genre;
  era: Era;
  songCount: number;
  combinationCount: number;
}

export interface CombinationResult {
  id: number;
  text: string;
  score: number;
  prefix: {
    text: string;
    song: string;
    artist: string;
    artistSlug: string;
  };
  suffix: {
    text: string;
    song: string;
    artist: string;
    artistSlug: string;
  };
}

export interface GenerateResponse {
  combinations: CombinationResult[];
  total_available: number;
}

export interface ArtistsResponse {
  artists: ArtistSummary[];
}

export interface StatsResponse {
  artistCount: number;
  songCount: number;
  combinationCount: number;
}
