# Song Title Generator — Implementation Plan

## Guiding Principles

- **Prove the engine before building UI.** If the combinations aren't funny, nothing else matters.
- **Pre-compute everything possible.** Serving should be a filtered SELECT, not a generation algorithm.
- **Curate aggressively, automate later.** Hand-pick 20-30 artists with their biggest hits. Automate data import in Phase 3.
- **Ship fast, learn from users.** The scoring system will be wrong on day one. User signals (shares, upvotes) will fix it.

---

## Phase 1: Prove the Engine (days 1-5)

**Goal:** Generate 100 hybrid titles, review them manually, confirm the concept works.

### Tasks

#### 1.1 Project scaffolding

- [ ] Initialize monorepo with npm workspaces
- [ ] Set up TypeScript config (base + per-package)
- [ ] Create `shared/types.ts` with core type definitions:
  - `Artist`, `Song`, `Fragment`, `Combination`
  - `PhraseType`, `Position`, `Mood`, `Genre`, `Era` union types
- [ ] Create `packages/pipeline/` package with dependencies:
  - `better-sqlite3` (database)
  - `@anthropic-ai/sdk` (Claude API for parsing)
  - `tsx` (TypeScript execution)

#### 1.2 Seed data

- [ ] Create `packages/pipeline/data/seed.json`
- [ ] Hand-curate 20-30 artists across genres:
  - Rock: The Beatles, Led Zeppelin, Queen, Pink Floyd, Nirvana
  - Metal: Metallica, Black Sabbath, Iron Maiden
  - Pop: Michael Jackson, Madonna, Lady Gaga, Taylor Swift, ABBA
  - Hip-hop: Eminem, Tupac, Notorious B.I.G.
  - R&B/Soul: Aretha Franklin, Stevie Wonder, Prince
  - Country: Johnny Cash, Dolly Parton
  - Electronic: Daft Punk, Depeche Mode
  - Other: David Bowie, Radiohead, Bob Marley
- [ ] For each artist: 15-30 of their most recognizable songs
- [ ] Include genre, era, fame_score, and estimated popularity per song

#### 1.3 Fragment parsing pipeline

- [ ] Implement rule-based splitter (`packages/pipeline/src/parse.ts`):
  - Split on prepositions: of, in, on, for, to, like, with, at, from, into
  - Split on conjunctions: and, or, but
  - Handle special patterns: "Don't [verb]", "Let [pronoun]", "[verb] Me"
  - Keep whole title as an additional fragment option
- [ ] Implement LLM-assisted parser:
  - Batch titles (50 per request) to Claude Haiku
  - Structured output: fragment text, position, phrase_type, mood, can_start, can_end
  - Parse and validate LLM output
  - Merge with rule-based results, preferring LLM when available
- [ ] Implement syllable counter (lookup table or algorithm)
- [ ] Store results in SQLite `fragments` table

#### 1.4 Grammar rules

- [ ] Create `packages/pipeline/data/grammar-rules.json`:
  - Compatibility matrix (which phrase_type pairs are valid)
  - See DESIGN.md "Grammar Compatibility Matrix" section
- [ ] Implement compatibility checker function

#### 1.5 Combination generator

- [ ] Implement `packages/pipeline/src/combine.ts`:
  - Iterate all (prefix, suffix) pairs where:
    - prefix.can_start = 1 AND suffix.can_end = 1
    - prefix.song_id != suffix.song_id
    - phrase types are compatible per grammar rules
  - Apply content filter (blocklist check)
  - Generate combined text string
- [ ] Implement `packages/pipeline/src/score.ts`:
  - Recognizability score (0-30) from song popularity + artist fame
  - Semantic collision score (0-25) from genre distance matrix
  - Cadence score (0-20) from syllable count
  - Tonal contrast score (0-15) from mood distance matrix
  - Length penalty (0 to -10) from word count
  - Composite score with threshold filtering (discard < 30)
- [ ] Store results in SQLite `combinations` table

#### 1.6 Validation

- [ ] Run pipeline end-to-end
- [ ] Export top 100 combinations to console/file
- [ ] Manual review: are they funny? grammatical? recognizable?
- [ ] Identify failure patterns and iterate on:
  - Fragment parsing (most likely issue)
  - Grammar compatibility rules
  - Scoring weights

### Phase 1 Exit Criteria

- Pipeline runs end-to-end without errors
- At least 50% of top-100 results are genuinely funny/shareable
- Fragment parsing handles at least 80% of titles correctly
- Scoring puts the best results near the top

### Phase 1 Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Fragment parsing produces garbage splits | High | Manual review + iteration; hand-curate top 200 songs |
| Scoring doesn't correlate with humor | Medium | Start with recognizability as primary signal; add LLM re-ranking in Phase 3 |
| Too few good combinations from 20 artists | Low | 20 artists x 20 songs = 400 titles ~ 1,000 fragments ~ 50K+ valid pairs |

---

## Phase 2: Minimal API + UI (days 6-10)

**Goal:** A working web app where you can generate and share hybrid titles.

### Tasks

#### 2.1 API server

- [ ] Set up `packages/api/` with Hono + better-sqlite3
- [ ] Implement database connection and query layer
- [ ] Implement `GET /api/generate`:
  - Accept: artists (slugs), genres, eras, count, exclude (IDs)
  - Query combinations table with filters
  - Order by score DESC with randomization factor (don't always show the same top results)
  - Return combination objects with full source attribution
- [ ] Implement `GET /api/artists`:
  - Return all artists with genre, era, song count, combination count
  - Accept genre/era filters
- [ ] Implement `GET /api/stats`:
  - Return total counts for landing page
- [ ] Add CORS headers for frontend dev

#### 2.2 Frontend scaffolding

- [ ] Set up `packages/web/` with Vite + React + Tailwind
- [ ] Configure Tailwind with playful theme (bold colors, large type)
- [ ] Set up API client module

#### 2.3 Core UI components

- [ ] `ArtistPicker`: multi-select dropdown/chip component
  - Search/filter artists by name
  - Show selected artists as removable chips
  - "All artists" default state
- [ ] `FilterBar`: genre and era dropdowns
- [ ] `GenerateButton`: large, prominent call-to-action
- [ ] `ResultCard`: displays one hybrid title
  - Large title text
  - Source attribution line: "Artist A x Artist B"
  - Source song names (smaller text or tooltip)
  - Copy-to-clipboard button
  - Share button (Web Share API with Twitter/X text fallback)
- [ ] `ResultList`: container for 5 result cards
- [ ] "Give Me More" button that fetches next batch, excluding already-seen IDs

#### 2.4 App assembly

- [ ] Single-page layout with header, filters, generate button, results
- [ ] Loading states (should be near-instant but handle gracefully)
- [ ] Empty states (no results for this filter combination)
- [ ] Mobile responsive layout (stack vertically)

#### 2.5 Deploy

- [ ] Containerize API with SQLite database bundled
- [ ] Deploy API to Railway or Fly.io
- [ ] Deploy frontend to Vercel or same host
- [ ] Verify end-to-end in production

### Phase 2 Exit Criteria

- App is accessible via public URL
- Users can generate titles with no filters, artist filters, or genre/era filters
- Results load in under 200ms
- Share button works on mobile and desktop
- No offensive combinations visible

---

## Phase 3: Polish + Expand (days 11-18)

**Goal:** Expand the dataset, improve quality, polish the experience.

### Tasks

#### 3.1 Data expansion

- [ ] Integrate MusicBrainz API for bulk artist/song import
- [ ] Integrate Spotify API for popularity scores
- [ ] Expand to 50-100 artists
- [ ] Re-run pipeline with expanded dataset
- [ ] Manual review of new high-scoring combinations

#### 3.2 Content filter hardening

- [ ] Integrate `bad-words` npm package as baseline
- [ ] Review all combinations with score > 50 for offensive content
- [ ] Build fragment-level exclusion list (fragments that produce many bad combos)
- [ ] Add reporting mechanism (flag button on results)

#### 3.3 Scoring improvements

- [ ] Add LLM re-ranking (optional, at request time):
  - Fetch top 20 candidates from DB
  - Send to Claude Haiku: "Rate these hybrid song titles 1-10 for humor"
  - Re-order by LLM score
  - Cache LLM scores back to DB for future requests
- [ ] Track which titles users copy/share (anonymous analytics)
- [ ] Use share data to adjust scoring weights

#### 3.4 UI polish

- [ ] Fun animations on generate (title reveal, card entrance)
- [ ] Typography: use a display font for titles, consider varied weights
- [ ] Color: derive card accent color from genre (metal=dark, pop=bright, etc.)
- [ ] "Explain this mashup" expandable section per result
- [ ] Favorites: save to local storage, view saved titles
- [ ] Stats counter animation on landing page

#### 3.5 SEO and sharing

- [ ] OG meta tags for shared links
- [ ] Consider per-title shareable URLs (/title/master-of-purple-rain)
- [ ] OG image generation (dynamic image with title text in album-art style)

---

## Phase 2.5: Quiz Mode (days 11-13)

**Goal:** A quiz game where users guess the source artists/songs behind a hybrid title. Adds replayability and a second reason to visit the app.

**Depends on:** Phase 2 API and combination data.

### Tasks

#### 2.5.1 Quiz API

- [ ] Implement `GET /api/quiz`:
  - Accept: genres, eras, difficulty, count (default 1)
  - Select a random combination with score above threshold
  - Return: hybrid title, combination ID, and answer payload (source songs, artists, genres, eras)
  - Answer payload encrypted or withheld server-side is unnecessary — just return it all; the UI controls reveal timing

#### 2.5.2 Parameter picker UI

- [ ] `QuizSetup` component:
  - Genre filter (multi-select chips: rock, pop, metal, hip-hop, etc.)
  - Era filter (multi-select: 60s, 70s, 80s, 90s, 2000s, 2010s+)
  - Difficulty selector:
    - **Hard:** hybrid title only
    - **Medium:** hybrid title + genres shown
    - **Easy:** hybrid title + genres + decades shown
  - "Start Quiz" button

#### 2.5.3 Quiz card UI

- [ ] `QuizCard` component:
  - Large hybrid title text (prominent, playful typography)
  - Hint chips below title (genre/era, shown based on difficulty)
  - "Reveal Answer" button or tap-to-reveal area
  - On reveal: animate in the two source songs + artists side by side
    - e.g. `"Master of Puppets" — Metallica` × `"Purple Rain" — Prince`
  - "Next" button to load another question

#### 2.5.4 Streak / session scoring

- [ ] Track correct/incorrect per session (no accounts needed)
  - User self-reports: "I knew it" / "No idea" buttons on reveal
  - Display current streak counter
  - Show session stats: total seen, "knew it" count, streak high
- [ ] Store session stats in localStorage for persistence across page reloads

#### 2.5.5 Navigation

- [ ] Add top-level nav or tab bar: **Generate** | **Quiz**
- [ ] Mobile-friendly: swipeable or tab-based navigation

### Phase 2.5 Exit Criteria

- Quiz is playable end-to-end with at least the seed dataset
- Difficulty levels visibly change the amount of information shown
- Reveal animation feels satisfying (not just a text swap)
- Streak counter works across multiple rounds
- No duplicate questions within a session

---

## Phase 4: Learn and Iterate (ongoing)

- [ ] User accounts (optional, for persistent favorites and voting)
- [ ] Upvote/downvote on results, feed into scoring
- [ ] Leaderboard: "Top titles this week"
- [ ] "Title of the day" feature
- [ ] Genre discovery mode: "surprise me with metal x country"
- [ ] A/B test scoring weight variations
- [ ] Consider public API for third-party use
- [ ] Consider user-submitted artists/songs (with moderation)

---

## Data Sources and Import Strategy

### MVP (Phase 1-2): Manual Seed Data

Hand-curate `seed.json`. Source song lists from Wikipedia discographies (public information). This is the fastest path to a working prototype.

### Growth (Phase 3+): API Integration

**MusicBrainz** (primary):
- Free, open, comprehensive
- REST API: `https://musicbrainz.org/ws/2/`
- Get artist recordings: `/artist/{mbid}?inc=recordings`
- Rate limit: 1 req/sec (fine for batch import)
- No API key needed

**Spotify** (supplementary):
- Excellent popularity scores
- Web API: `https://api.spotify.com/v1/`
- Get artist top tracks: `/artists/{id}/top-tracks`
- Free tier sufficient
- Requires OAuth client credentials

### Import Pipeline

```
seed.json / MusicBrainz / Spotify
        |
    import.ts (normalize, deduplicate)
        |
    parse.ts (rule-based split + LLM batch)
        |
    tag.ts (mood/tone tagging via LLM)
        |
    combine.ts (pairwise generation with grammar filter)
        |
    score.ts (compute composite scores)
        |
    filter.ts (content filter, threshold filter)
        |
    export.ts (write to database.sqlite)
```

Total pipeline runtime estimate for 50 artists / 1,000 songs: ~5 minutes (dominated by LLM API calls for parsing).

---

## Hardest Problems (Ranked)

### 1. Fragment parsing quality

**Why it's hard:** Song titles have wildly varying structures. "A Day in the Life" splits differently than "Help!" which splits differently than "Superstition". Incorrect splits produce nonsensical combinations.

**Approach:** Hybrid rule-based + LLM parsing. Manual curation of top songs. Iterate based on output quality.

**Success metric:** 80%+ of fragments produce at least one good combination.

### 2. Defining and measuring "funny"

**Why it's hard:** Humor is subjective, contextual, and hard to formalize. A scoring formula will never fully capture it.

**Approach:** Start with recognizability as primary proxy (famous + famous = interesting). Add genre/mood contrast. Iterate with LLM re-ranking and user feedback.

**Success metric:** 50%+ of top-10 results per generation are genuinely amusing to a random user.

### 3. Content filtering

**Why it's hard:** Innocent fragments combine in unpredictable ways. The offensive combination space is much larger than any blocklist.

**Approach:** Three-layer filtering (blocklist + fragment exclusion + manual review). Treat content safety as ongoing, not one-time.

**Success metric:** Zero offensive results in normal usage. User flag mechanism for edge cases.

### 4. Replayability

**Why it's hard:** With 20 artists, the high-quality combination pool might be only a few hundred titles. Users will see repeats quickly.

**Approach:** Expand artist count (Phase 3). Randomize within score bands rather than strict ranking. Track seen combinations per session.

**Success metric:** A user can generate 10+ times without seeing duplicates.

---

## Rule-Based vs. AI-Assisted

| Component | v1 Approach | Why | v2 Evolution |
|---|---|---|---|
| Title parsing | Rules + LLM (import time) | Rules handle common patterns, LLM handles ambiguity | Fine-tune parsing prompt based on error analysis |
| Grammar compatibility | Rule-based matrix | Small, explicit, debuggable | Expand matrix based on failure analysis |
| Mood/tone tagging | LLM (import time) | Too nuanced for rules, cheap as batch job | Cache tags, only re-tag new imports |
| Scoring | Rule-based formula | Fast, deterministic, tunable | Add LLM re-ranking for top N candidates |
| Content filtering | Rule-based blocklist | Deterministic, no false negatives | Add LLM toxicity check for edge cases |
| Combination generation | Offline batch | Makes serving instant, enables quality control | Add real-time generation for custom requests |

### LLM Cost Estimates

| Operation | Model | Frequency | Cost estimate |
|---|---|---|---|
| Fragment parsing (import) | Claude Haiku | Once per import (~1K titles) | ~$0.10 |
| Mood tagging (import) | Claude Haiku | Once per import (~1K titles) | ~$0.05 |
| Re-ranking (serving, v2) | Claude Haiku | Per request (20 candidates) | ~$0.001/request |
| Content review (import, v2) | Claude Haiku | Once per import (~50K combos) | ~$0.50 |

Total import cost for 1,000 songs: under $1. Re-ranking at 1,000 requests/day: ~$1/day.

---

## Sonnet Implementation Order

Each task is self-contained and references the relevant DESIGN.md section:

1. **Monorepo scaffolding** — `package.json` workspaces, tsconfig, shared types. Pure boilerplate.
2. **Seed data creation** — `seed.json` with 20+ artists. Creative task, benefits from broad knowledge.
3. **SQLite schema** — Copy from DESIGN.md, create migration script.
4. **Rule-based parser** — `parse.ts`. String manipulation, well-defined rules.
5. **LLM parser integration** — `parse.ts` addition. Anthropic SDK, structured prompts.
6. **Syllable counter** — Utility function. Known algorithms exist.
7. **Combination generator** — `combine.ts`. Nested loop with grammar filter. Pure logic.
8. **Scoring engine** — `score.ts`. Arithmetic with lookup tables. Pure logic.
9. **Content filter** — `filter.ts`. Regex matching + blocklist. Pure logic.
10. **Pipeline orchestrator** — `run.ts`. Wires steps 4-9 together.
11. **API server** — Hono routes, SQLite queries. Standard web server.
12. **Frontend** — React components per DESIGN.md wireframe.

### Key Files to Read Before Implementing

- `DESIGN.md` — Full technical spec
- `shared/types.ts` — All TypeScript types (created in step 1)
- `packages/pipeline/data/grammar-rules.json` — Compatibility matrix
- `packages/pipeline/data/seed.json` — Source data format
