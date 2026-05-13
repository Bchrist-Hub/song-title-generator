# Song Title Generator — Design Specification

## Product Overview

A web app that generates funny hybrid song titles by mixing existing song titles from famous artists. Humor comes from recognizability, semantic collision, tonal contrast, partial coherence, and cadence — not random word mixing.

### Examples

| Hybrid title | Sources |
|---|---|
| Yesterday Nothing Else Matters | The Beatles × Metallica |
| Master of Purple Rain | Metallica × Prince |
| Smells Like Bad Romance | Nirvana × Lady Gaga |
| Hotel California Dreams | Eagles × Fleetwood Mac |
| Let It Sandman | The Beatles × Metallica |

### Legal Scope

Song titles are not copyrightable (established in US/EU law). The MVP produces title recombinations only. Explicitly excluded: lyrics, audio, voice cloning, album art, direct artist imitation.

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│                   Frontend (React + Vite)                 │
│   Artist picker · Generate button · Result cards         │
│   Share buttons · Favorites · Infinite scroll            │
└──────────────────────────┬───────────────────────────────┘
                           │ REST API
┌──────────────────────────▼───────────────────────────────┐
│                    Backend (Node + Hono)                  │
│                                                          │
│   ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│   │  Generator    │  │   Scorer /   │  │   Content    │  │
│   │  (query DB)   │  │   Ranker     │  │   Filter     │  │
│   └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  │
│          │                 │                  │           │
│   ┌──────▼─────────────────▼──────────────────▼───────┐  │
│   │              SQLite Database                      │  │
│   │   (pre-parsed fragments + pre-computed pairs)     │  │
│   └───────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────┘

┌──────────────────────────────────────────────────────────┐
│              Offline Pipeline (CLI tool)                  │
│   Import → Parse → Tag → Combine → Score → Store         │
└──────────────────────────────────────────────────────────┘
```

### Key Architectural Decision: Pre-Computation

Combinations are generated and scored **offline** (at import time), not at request time. The API serves pre-computed results from SQLite.

**Why:** Instant response times, consistent quality, easy content moderation, simple API layer. Tradeoff: adding new artists requires re-running the pipeline (minutes, automated).

### Tech Stack

| Layer | Technology | Rationale |
|---|---|---|
| Frontend | React + Vite + Tailwind CSS | Fast to ship, playful UI, good DX |
| Backend | Node.js + Hono | Lightweight, fast, TypeScript throughout |
| Database | SQLite via better-sqlite3 | Zero ops, single file, fast reads, perfect for read-heavy small dataset |
| Pipeline | Node.js CLI scripts | Same language as backend, uses Claude Haiku API for parsing |
| Deployment | Railway (full-stack) or Vercel + Fly.io | Simple, cheap, scalable enough |

### Why SQLite

The dataset is small (~50K-200K pre-computed pairs), workload is read-heavy, and writes only happen during pipeline runs. SQLite eliminates all infrastructure complexity. Migrate to Postgres later only if concurrent writes become necessary (user accounts, voting).

---

## Database Schema

### `artists`

| Column | Type | Description |
|---|---|---|
| id | INTEGER PK | Auto-increment |
| name | TEXT NOT NULL | Display name ("The Beatles") |
| slug | TEXT UNIQUE | URL-safe identifier ("the-beatles") |
| genre | TEXT | Primary genre: rock, pop, metal, hip-hop, country, r-and-b, electronic, classical |
| era | TEXT | Primary era: 60s, 70s, 80s, 90s, 2000s, 2010s, 2020s |
| mood | TEXT | Dominant mood: dark, romantic, aggressive, whimsical, melancholic, upbeat, rebellious |
| fame_score | INTEGER | 1-10, editorial rating of cultural recognizability |

### `songs`

| Column | Type | Description |
|---|---|---|
| id | INTEGER PK | Auto-increment |
| artist_id | INTEGER FK | References artists.id |
| title | TEXT NOT NULL | Original title ("Master of Puppets") |
| popularity | INTEGER | 0-100, from Spotify or editorial estimate |
| UNIQUE | (artist_id, title) | No duplicate titles per artist |

### `fragments`

The core table. Each song title is pre-split into reusable fragments with linguistic annotations.

| Column | Type | Description |
|---|---|---|
| id | INTEGER PK | Auto-increment |
| song_id | INTEGER FK | References songs.id |
| text | TEXT NOT NULL | The fragment text ("Master of", "Purple Rain") |
| position | TEXT NOT NULL | prefix, core, suffix |
| phrase_type | TEXT NOT NULL | See phrase type taxonomy below |
| mood | TEXT | dark, romantic, aggressive, whimsical, melancholic, upbeat |
| syllable_count | INTEGER | For cadence scoring |
| can_start | INTEGER | 1 if this fragment can begin a hybrid title |
| can_end | INTEGER | 1 if this fragment can end a hybrid title |
| original_title | TEXT NOT NULL | Denormalized source title for display |

### `combinations`

Pre-computed valid hybrid titles, scored and filtered.

| Column | Type | Description |
|---|---|---|
| id | INTEGER PK | Auto-increment |
| prefix_id | INTEGER FK | References fragments.id |
| suffix_id | INTEGER FK | References fragments.id |
| text | TEXT NOT NULL | Full hybrid title ("Master of Purple Rain") |
| score | REAL NOT NULL | Composite quality/humor score |
| prefix_artist_id | INTEGER FK | Denormalized for fast artist filtering |
| suffix_artist_id | INTEGER FK | Denormalized for fast artist filtering |
| prefix_genre | TEXT | Denormalized for fast genre filtering |
| suffix_genre | TEXT | Denormalized for fast genre filtering |

**Indexes:**

```sql
CREATE INDEX idx_combinations_score ON combinations(score DESC);
CREATE INDEX idx_combinations_artists ON combinations(prefix_artist_id, suffix_artist_id);
CREATE INDEX idx_combinations_genres ON combinations(prefix_genre, suffix_genre);
```

### `blocked_patterns`

| Column | Type | Description |
|---|---|---|
| pattern | TEXT PK | Regex or exact-match string for content filtering |

---

## Fragment Parsing

### Phrase Type Taxonomy

| Phrase type | Example fragment | Typical position | Combines with (as prefix→) |
|---|---|---|---|
| noun_phrase | "Purple Rain", "Bohemian Rhapsody" | core, suffix | standalone_noun, noun_phrase |
| verb_phrase | "Smells Like", "Matters" | prefix, suffix | noun_phrase, standalone_noun, adjective |
| prep_phrase | "Master of", "Stairway to" | prefix | standalone_noun, noun_phrase |
| imperative | "Let It", "Don't Stop" | prefix | verb_phrase, standalone_noun, noun_phrase |
| adjective | "Bad", "Black" | prefix | noun_phrase, standalone_noun |
| standalone_noun | "Sandman", "Thunder" | core, suffix | (rarely used as prefix) |
| compound | "Hotel California" | any | context-dependent |

### Grammar Compatibility Matrix

This table defines which prefix→suffix phrase type pairs produce grammatically valid combinations.

| Prefix ↓ / Suffix → | noun_phrase | verb_phrase | prep_phrase | standalone_noun | adjective | compound |
|---|---|---|---|---|---|---|
| **noun_phrase** | - | - | - | - | - | - |
| **verb_phrase** | YES | - | - | YES | YES | YES |
| **prep_phrase** | YES | - | - | YES | - | YES |
| **imperative** | YES | YES | - | YES | - | YES |
| **adjective** | YES | - | - | YES | - | YES |
| **compound** | - | YES | - | - | - | - |

### Parsing Pipeline

Each title goes through three stages:

**Stage 1 — Rule-based splitting.** Split on prepositions (of, in, on, for, to, like, with), conjunctions (and, or, but), and common structural patterns. This handles ~70% of titles correctly.

**Stage 2 — LLM-assisted parsing.** Send remaining/ambiguous titles to Claude Haiku in batches with structured output. Prompt asks for: fragment text, position, phrase_type, can_start, can_end, mood. Cost: ~$0.01 per 100 titles. Runs once per import.

**Stage 3 — Manual review.** Curate fragments for the top ~200 most famous songs by hand. These carry the most recognizability weight, so correct parsing matters most.

### Parsing Examples

```
"Enter Sandman"
  → "Enter" (prefix, imperative, can_start=1, mood=aggressive)
  → "Sandman" (suffix, standalone_noun, can_end=1, mood=dark)

"Smells Like Teen Spirit"
  → "Smells Like" (prefix, verb_phrase, can_start=1, mood=rebellious)
  → "Teen Spirit" (suffix, noun_phrase, can_end=1, mood=rebellious)

"Stairway to Heaven"
  → "Stairway to" (prefix, prep_phrase, can_start=1, mood=melancholic)
  → "Heaven" (suffix, standalone_noun, can_end=1, mood=upbeat)

"Bohemian Rhapsody"
  → "Bohemian Rhapsody" (core, compound, can_start=1, can_end=1, mood=whimsical)
  → "Bohemian" (prefix, adjective, can_start=1, mood=whimsical)
  → "Rhapsody" (suffix, standalone_noun, can_end=1, mood=romantic)

"Don't Stop Believin'"
  → "Don't Stop" (prefix, imperative, can_start=1, mood=upbeat)
  → "Believin'" (suffix, verb_phrase, can_end=1, mood=upbeat)
```

Note: some titles produce multiple valid fragment sets. Store all of them — more fragments means more combination possibilities.

---

## Scoring System

### Composite Score Formula (v1, rule-based)

```
score = recognizability + semantic_collision + cadence + tonal_contrast + length_penalty
```

All components are normalized to produce a final score in the range 0-100.

### Component Breakdown

#### Recognizability (0-30 points)

How famous are the source songs/artists?

```
recognizability = (
  (prefix_song.popularity / 100) * 15
  + (suffix_song.popularity / 100) * 15
) * ((prefix_artist.fame_score + suffix_artist.fame_score) / 20)
```

Rationale: combinations from well-known songs are funnier because the audience catches both references.

#### Semantic Collision (0-25 points)

How different are the source contexts?

Pre-defined genre distance matrix:

```
Genre distances (0-25 scale):
  metal ↔ pop:        25
  country ↔ hip-hop:  25
  classical ↔ punk:   25
  metal ↔ classical:  20
  rock ↔ electronic:  18
  pop ↔ r-and-b:      5
  rock ↔ metal:       8
  pop ↔ rock:         10
```

Same-artist combinations always score 0 for this component and are excluded.

#### Cadence (0-20 points)

Does the combined title have a natural rhythmic flow?

```
total_syllables = prefix.syllable_count + suffix.syllable_count

cadence =
  if total_syllables in [4, 5, 6]: 20    # sweet spot
  if total_syllables in [3, 7]:    15
  if total_syllables in [8, 9]:    10
  if total_syllables < 3:          5
  if total_syllables > 9:          0
```

#### Tonal Contrast (0-15 points)

Do the fragments clash in mood/tone?

Pre-defined mood distance matrix:

```
Mood distances (0-15 scale):
  dark ↔ upbeat:         15
  aggressive ↔ romantic: 15
  melancholic ↔ upbeat:  12
  dark ↔ whimsical:      12
  aggressive ↔ upbeat:   10
  romantic ↔ rebellious: 10
  dark ↔ romantic:       8
  same mood:             0
```

#### Length Penalty (0 to -10 points)

```
word_count = number of words in combined title

penalty =
  if word_count <= 5: 0
  if word_count == 6: -3
  if word_count == 7: -6
  if word_count >= 8: -10
```

### Score Thresholds

| Score range | Treatment |
|---|---|
| 70-100 | Excellent — show first, feature on leaderboards |
| 50-69 | Good — show in normal rotation |
| 30-49 | Mediocre — store but show only when filters narrow the pool |
| 0-29 | Poor — discard, do not store |

### Future Scoring (v2)

- LLM re-ranking: send top 20 candidates to Claude Haiku at request time for humor rating. Cheap ($0.001/request) and dramatically improves output quality.
- User signal: track shares and upvotes, feed back into scoring weights.
- A/B test scoring weights to optimize for engagement.

---

## Content Filtering

### Three-Layer Approach

**Layer 1 — Blocklist.** A maintained list of regex patterns that catch slurs, sexual content, and offensive combinations. Applied during pre-computation. Source: `bad-words` npm package as a baseline, plus custom patterns.

**Layer 2 — Fragment exclusion.** Flag specific fragments that produce disproportionately many offensive combinations. Remove them from the fragment pool rather than filtering one-by-one.

**Layer 3 — Manual review.** For v1, manually review all combinations with score > 50 (the ones users will actually see). This is feasible because the high-quality set is small relative to the full combinatorial space.

### Offensive Combination Types to Watch

- Fragments that are innocent alone but offensive together
- Combinations that read as violent threats
- Combinations that reference real tragedies
- Combinations with unintended sexual meanings
- Combinations that could be read as targeting specific groups

---

## API Design

### Endpoints

#### `GET /api/generate`

Returns a set of hybrid titles matching the given filters.

Query parameters:
- `artists` (optional): comma-separated artist slugs. If omitted, draws from all artists.
- `genres` (optional): comma-separated genre filters.
- `eras` (optional): comma-separated era filters.
- `count` (optional): number of results, default 5, max 20.
- `exclude` (optional): comma-separated combination IDs to exclude (for "give me more" without repeats).

Response:
```json
{
  "combinations": [
    {
      "id": 4821,
      "text": "Master of Purple Rain",
      "score": 87,
      "prefix": {
        "text": "Master of",
        "song": "Master of Puppets",
        "artist": "Metallica",
        "artistSlug": "metallica"
      },
      "suffix": {
        "text": "Purple Rain",
        "song": "Purple Rain",
        "artist": "Prince",
        "artistSlug": "prince"
      }
    }
  ],
  "total_available": 342
}
```

#### `GET /api/artists`

Returns the list of available artists with metadata.

Query parameters:
- `genre` (optional): filter by genre
- `era` (optional): filter by era

Response:
```json
{
  "artists": [
    {
      "slug": "metallica",
      "name": "Metallica",
      "genre": "metal",
      "era": "80s",
      "songCount": 42,
      "combinationCount": 1847
    }
  ]
}
```

#### `GET /api/stats`

Returns global stats for the landing page.

Response:
```json
{
  "artistCount": 50,
  "songCount": 1200,
  "combinationCount": 87432
}
```

---

## Frontend Design

### Pages

**Landing / Generator page (single page app):**

```
┌──────────────────────────────────────────────┐
│          🎵 Song Title Mashup                │
│                                              │
│  ┌──────────────────────────────────────┐    │
│  │  Select artists (or leave empty      │    │
│  │  for random):                        │    │
│  │  [The Beatles ×] [Metallica ×]       │    │
│  │  [+ Add artist...]                   │    │
│  └──────────────────────────────────────┘    │
│                                              │
│  Genre: [All ▾]   Era: [All ▾]              │
│                                              │
│         [ ★ Generate Titles ★ ]              │
│                                              │
│  ┌──────────────────────────────────────┐    │
│  │  "Master of Purple Rain"             │    │
│  │   Metallica × Prince          [📋🔗] │    │
│  ├──────────────────────────────────────┤    │
│  │  "Yesterday Nothing Else Matters"    │    │
│  │   The Beatles × Metallica     [📋🔗] │    │
│  ├──────────────────────────────────────┤    │
│  │  "Smells Like Bad Romance"           │    │
│  │   Nirvana × Lady Gaga         [📋🔗] │    │
│  └──────────────────────────────────────┘    │
│                                              │
│         [ ↻ Give Me More ]                   │
│                                              │
│  50 artists · 1,200 songs · 87,432 combos   │
└──────────────────────────────────────────────┘
```

### UI Principles

- Big, bold title text — the hybrid title is the star
- Source attribution always visible but secondary
- One-tap copy and share
- Instant results — no loading spinners (pre-computed data)
- Playful typography and color
- Mobile-first layout

---

## Codebase Structure

```
song-title-generator/
├── packages/
│   ├── web/                       # Frontend
│   │   ├── src/
│   │   │   ├── components/
│   │   │   │   ├── ArtistPicker.tsx
│   │   │   │   ├── GenerateButton.tsx
│   │   │   │   ├── ResultCard.tsx
│   │   │   │   ├── FilterBar.tsx
│   │   │   │   └── ShareButton.tsx
│   │   │   ├── hooks/
│   │   │   │   ├── useGenerate.ts
│   │   │   │   └── useFavorites.ts
│   │   │   ├── App.tsx
│   │   │   └── main.tsx
│   │   ├── index.html
│   │   ├── tailwind.config.ts
│   │   ├── vite.config.ts
│   │   ├── tsconfig.json
│   │   └── package.json
│   │
│   ├── api/                       # Backend
│   │   ├── src/
│   │   │   ├── routes/
│   │   │   │   ├── generate.ts
│   │   │   │   ├── artists.ts
│   │   │   │   └── stats.ts
│   │   │   ├── db/
│   │   │   │   ├── schema.sql
│   │   │   │   ├── queries.ts
│   │   │   │   └── connection.ts
│   │   │   ├── engine/
│   │   │   │   ├── generator.ts   # Query logic, filter application
│   │   │   │   ├── scorer.ts      # Scoring formula
│   │   │   │   └── filter.ts      # Content filter
│   │   │   └── index.ts           # Server entry point
│   │   ├── tsconfig.json
│   │   └── package.json
│   │
│   └── pipeline/                  # Offline data pipeline
│       ├── src/
│       │   ├── import.ts          # Read seed data, call external APIs
│       │   ├── parse.ts           # Fragment parsing (rules + LLM)
│       │   ├── tag.ts             # Mood/tone tagging via LLM
│       │   ├── combine.ts         # Generate valid pairs
│       │   ├── score.ts           # Score all pairs
│       │   ├── filter.ts          # Content filter pass
│       │   ├── export.ts          # Write to SQLite
│       │   └── run.ts             # Orchestrate full pipeline
│       ├── data/
│       │   ├── seed.json          # Initial artist/song data
│       │   ├── grammar-rules.json # Compatibility matrix
│       │   ├── genre-distances.json
│       │   ├── mood-distances.json
│       │   └── blocklist.json     # Offensive pattern list
│       ├── tsconfig.json
│       └── package.json
│
├── shared/
│   └── types.ts                   # Shared TypeScript types
│
├── database.sqlite                # Generated by pipeline, served by API
├── package.json                   # Workspace root (npm workspaces)
├── tsconfig.base.json
├── DESIGN.md                      # This file
└── PLAN.md                        # Implementation roadmap
```
