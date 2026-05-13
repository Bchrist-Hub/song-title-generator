import type { ArtistsResponse, GenerateResponse, StatsResponse } from "@song-gen/shared";

const BASE = "/api";

export async function fetchStats(): Promise<StatsResponse> {
  const r = await fetch(`${BASE}/stats`);
  if (!r.ok) throw new Error("Failed to fetch stats");
  return r.json() as Promise<StatsResponse>;
}

export async function fetchArtists(): Promise<ArtistsResponse> {
  const r = await fetch(`${BASE}/artists`);
  if (!r.ok) throw new Error("Failed to fetch artists");
  return r.json() as Promise<ArtistsResponse>;
}

export async function generateCombinations(opts: {
  artists?: string[];
  genres?: string[];
  eras?: string[];
  count?: number;
  exclude?: number[];
}): Promise<GenerateResponse> {
  const url = new URL(`${BASE}/generate`, window.location.origin);
  if (opts.artists?.length) url.searchParams.set("artists", opts.artists.join(","));
  if (opts.genres?.length)  url.searchParams.set("genres",  opts.genres.join(","));
  if (opts.eras?.length)    url.searchParams.set("eras",    opts.eras.join(","));
  if (opts.count)           url.searchParams.set("count",   String(opts.count));
  if (opts.exclude?.length) url.searchParams.set("exclude", opts.exclude.join(","));
  const r = await fetch(url.toString());
  if (!r.ok) throw new Error("Failed to generate");
  return r.json() as Promise<GenerateResponse>;
}
