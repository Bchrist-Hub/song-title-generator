import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { readFileSync, existsSync } from "fs";
import { dirname, resolve, relative } from "path";
import { fileURLToPath } from "url";
import type { Database } from "sql.js";
import { getDatabase, closeDatabase } from "./db/connection.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

type SqlValue = string | number | null | Uint8Array;
type Params = (string | number | null)[];

const genreDistances: Record<string, number> = JSON.parse(
  readFileSync(resolve(__dirname, "../../../packages/pipeline/data/genre-distances.json"), "utf8")
).distances;

const GENRE_BONUS_MAX = 8;

function genreBonus(prefixGenre: string, suffixGenre: string): number {
  if (prefixGenre === suffixGenre) return 0;
  const key1 = `${prefixGenre}+${suffixGenre}`;
  const key2 = `${suffixGenre}+${prefixGenre}`;
  const raw = genreDistances[key1] ?? genreDistances[key2] ?? 0;
  return Math.round((raw / 25) * GENRE_BONUS_MAX);
}

function query(db: Database, sql: string, params: Params = []): Record<string, SqlValue>[] {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params as never);
  const rows: Record<string, SqlValue>[] = [];
  while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, SqlValue>);
  stmt.free();
  return rows;
}

function queryOne(db: Database, sql: string, params: Params = []): Record<string, SqlValue> | null {
  return query(db, sql, params)[0] ?? null;
}

const app = new Hono();
app.use("*", cors());

// GET /api/generate
app.get("/api/generate", async (c) => {
  const db = await getDatabase();

  const artists = (c.req.query("artists") ?? "").split(",").filter(Boolean);
  const genres  = (c.req.query("genres")  ?? "").split(",").filter(Boolean);
  const eras    = (c.req.query("eras")    ?? "").split(",").filter(Boolean);
  const count   = Math.min(parseInt(c.req.query("count") ?? "5"), 20);
  const exclude = (c.req.query("exclude") ?? "").split(",").filter(Boolean).map(Number);

  const conds: string[] = ["score >= 40"];
  const params: Params = [];

  if (artists.length) {
    const phs = artists.map(() => "?").join(",");
    conds.push(`prefix_artist_id IN (SELECT id FROM artists WHERE slug IN (${phs}))`);
    conds.push(`suffix_artist_id IN (SELECT id FROM artists WHERE slug IN (${phs}))`);
    params.push(...artists, ...artists);
    // With multiple artists, force a cross-artist combination
    if (artists.length > 1) conds.push("prefix_artist_id != suffix_artist_id");
  }

  if (genres.length) {
    const phs = genres.map(() => "?").join(",");
    conds.push(`prefix_genre IN (${phs})`);
    conds.push(`suffix_genre IN (${phs})`);
    params.push(...genres, ...genres);
    // With multiple genres, force a cross-genre combination
    if (genres.length > 1) conds.push("prefix_genre != suffix_genre");
  }

  if (eras.length) {
    const phs = eras.map(() => "?").join(",");
    conds.push(`prefix_artist_id IN (SELECT id FROM artists WHERE era IN (${phs}))`);
    conds.push(`suffix_artist_id IN (SELECT id FROM artists WHERE era IN (${phs}))`);
    params.push(...eras, ...eras);
    // With multiple eras, force a cross-era combination
    if (eras.length > 1) {
      conds.push(
        "(SELECT era FROM artists WHERE id = prefix_artist_id) !=" +
        " (SELECT era FROM artists WHERE id = suffix_artist_id)"
      );
    }
  }

  if (exclude.length) {
    conds.push(`id NOT IN (${exclude.map(() => "?").join(",")})`);
    params.push(...exclude);
  }

  const where = `WHERE ${conds.join(" AND ")}`;

  const countRow = queryOne(db, `SELECT COUNT(*) AS n FROM combinations ${where}`, params);
  const total_available = (countRow?.n ?? 0) as number;

  // Genre bonus applies when user isn't filtering to a single genre
  const applyGenreBonus = genres.length !== 1;
  const oversample = applyGenreBonus ? count * 4 : count;

  const rows = query(db, `
    SELECT id, text, score, prefix_genre, suffix_genre,
           prefix_text, prefix_song, prefix_artist, prefix_artist_slug,
           suffix_text,  suffix_song,  suffix_artist,  suffix_artist_slug
    FROM combinations
    ${where}
    ORDER BY RANDOM()
    LIMIT ?
  `, [...params, oversample]);

  let scored = rows.map((r) => ({
    row: r,
    effectiveScore: (r.score as number) + (applyGenreBonus
      ? genreBonus(r.prefix_genre as string, r.suffix_genre as string)
      : 0),
  }));

  if (applyGenreBonus) {
    scored.sort((a, b) => b.effectiveScore - a.effectiveScore);
    scored = scored.slice(0, count);
  }

  const combinations = scored.map(({ row: r, effectiveScore }) => ({
    id:     r.id,
    text:   r.text,
    score:  effectiveScore,
    prefix: { text: r.prefix_text, song: r.prefix_song, artist: r.prefix_artist, artistSlug: r.prefix_artist_slug },
    suffix: { text: r.suffix_text, song: r.suffix_song, artist: r.suffix_artist, artistSlug: r.suffix_artist_slug },
  }));

  return c.json({ combinations, total_available });
});

// GET /api/artists
app.get("/api/artists", async (c) => {
  const db = await getDatabase();

  const genre = c.req.query("genre");
  const era   = c.req.query("era");

  const conds: string[] = [];
  const params: Params = [];
  if (genre) { conds.push("a.genre = ?"); params.push(genre); }
  if (era)   { conds.push("a.era = ?");   params.push(era);   }

  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

  const rows = query(db, `
    SELECT
      a.slug, a.name, a.genre, a.era,
      COUNT(DISTINCT s.id) AS song_count,
      (SELECT COUNT(*) FROM combinations
       WHERE prefix_artist_id = a.id OR suffix_artist_id = a.id) AS combo_count
    FROM artists a
    LEFT JOIN songs s ON s.artist_id = a.id
    ${where}
    GROUP BY a.id
    ORDER BY a.name
  `, params);

  const artists = rows.map((r) => ({
    slug:             r.slug,
    name:             r.name,
    genre:            r.genre,
    era:              r.era,
    songCount:        r.song_count,
    combinationCount: r.combo_count,
  }));

  return c.json({ artists });
});

// GET /api/stats
app.get("/api/stats", async (c) => {
  const db = await getDatabase();

  const row = queryOne(db, `
    SELECT
      (SELECT COUNT(*) FROM artists)      AS artist_count,
      (SELECT COUNT(*) FROM songs)        AS song_count,
      (SELECT COUNT(*) FROM combinations) AS combo_count
  `);

  return c.json({
    artistCount:      row?.artist_count ?? 0,
    songCount:        row?.song_count   ?? 0,
    combinationCount: row?.combo_count  ?? 0,
  });
});

// ── Static file serving (production) ────────────────────────────────────────
const PUBLIC_DIR = resolve(__dirname, "../public");

if (existsSync(PUBLIC_DIR)) {
  // path relative to cwd for serveStatic
  const staticRoot = relative(process.cwd(), PUBLIC_DIR);
  app.use("/*", serveStatic({ root: staticRoot }));
  app.get("/*", (c) => {
    const html = readFileSync(resolve(PUBLIC_DIR, "index.html"), "utf8");
    return c.html(html);
  });
}

process.on("SIGTERM", () => { closeDatabase(); process.exit(0); });
process.on("SIGINT",  () => { closeDatabase(); process.exit(0); });

await getDatabase();

const PORT = parseInt(process.env.PORT ?? "3001", 10);
serve({ fetch: app.fetch, port: PORT, hostname: "0.0.0.0" }, (info) => {
  console.log(`Song Gen API  →  http://localhost:${info.port}`);
});
