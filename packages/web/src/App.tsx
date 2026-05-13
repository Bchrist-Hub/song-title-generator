import { useState, useEffect, useCallback } from "react";
import type { ArtistSummary, CombinationResult } from "@song-gen/shared";
import { fetchStats, fetchArtists, generateCombinations } from "./api/client";
import { ArtistPicker } from "./components/ArtistPicker";
import { FilterBar } from "./components/FilterBar";
import { ResultCard, ResultCardSkeleton } from "./components/ResultCard";

const RESULT_COUNT = 5;

export function App() {
  const [stats, setStats] = useState<{ artistCount: number; combinationCount: number } | null>(null);
  const [artists, setArtists] = useState<ArtistSummary[]>([]);
  const [selectedArtists, setSelectedArtists] = useState<string[]>([]);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [selectedEras, setSelectedEras] = useState<string[]>([]);
  const [results, setResults] = useState<CombinationResult[]>([]);
  const [seenIds, setSeenIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasGenerated, setHasGenerated] = useState(false);
  const [empty, setEmpty] = useState(false);

  useEffect(() => {
    fetchStats().then(setStats).catch(console.error);
    fetchArtists().then((r) => setArtists(r.artists)).catch(console.error);
  }, []);

  useEffect(() => {
    setSeenIds([]);
    setResults([]);
    setHasGenerated(false);
    setEmpty(false);
  }, [selectedArtists, selectedGenres, selectedEras]);

  const handleGenerate = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    setEmpty(false);
    try {
      const res = await generateCombinations({
        artists: selectedArtists,
        genres:  selectedGenres,
        eras:    selectedEras,
        count:   RESULT_COUNT,
        exclude: seenIds,
      });
      if (res.combinations.length === 0) {
        setEmpty(true);
        setResults([]);
      } else {
        setResults(res.combinations);
        setSeenIds((prev) => [...prev, ...res.combinations.map((c) => c.id as number)]);
      }
      setHasGenerated(true);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, [loading, selectedArtists, selectedGenres, selectedEras, seenIds]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter" && e.target === document.body) handleGenerate();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleGenerate]);

  const hasFilters = selectedArtists.length > 0 || selectedGenres.length > 0 || selectedEras.length > 0;

  return (
    <div className="min-h-screen bg-zinc-950 text-white">
      <div className="max-w-2xl mx-auto px-4 py-10 sm:py-16">

        {/* Header */}
        <div className="text-center mb-14">
          <h1 className="text-4xl sm:text-5xl font-black tracking-tight mb-3 text-white">
            Song Title Mashup
          </h1>
          <p className="text-zinc-400 text-lg">
            Blend iconic song titles into beautiful disasters.
          </p>
          {stats && (
            <p className="text-zinc-600 text-sm mt-2">
              {Number(stats.combinationCount).toLocaleString()} mashups from {stats.artistCount} artists
            </p>
          )}
        </div>

        {/* Filters */}
        <div className="space-y-6 mb-8">
          <ArtistPicker artists={artists} selected={selectedArtists} onChange={setSelectedArtists} />
          <FilterBar
            selectedGenres={selectedGenres}
            selectedEras={selectedEras}
            onGenresChange={setSelectedGenres}
            onErasChange={setSelectedEras}
          />
        </div>

        {/* Generate button */}
        <button
          onClick={handleGenerate}
          disabled={loading}
          className="w-full py-4 rounded-2xl font-black text-xl tracking-wide bg-rose-500 hover:bg-rose-400 active:bg-rose-600 text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-lg shadow-rose-500/20 mb-10"
        >
          {loading ? "Generating…" : hasGenerated ? "Give Me More" : "Generate"}
        </button>

        {/* Results */}
        {loading && (
          <div className="space-y-4">
            {Array.from({ length: RESULT_COUNT }).map((_, i) => (
              <ResultCardSkeleton key={i} index={i} />
            ))}
          </div>
        )}

        {!loading && empty && (
          <p className="text-center text-zinc-500">
            No mashups found{hasFilters ? " for these filters" : ""}. Try broadening your selection.
          </p>
        )}

        {!loading && results.length > 0 && (
          <div className="space-y-4">
            {results.map((combo, i) => (
              <ResultCard key={combo.id as number} combo={combo} index={i} />
            ))}
          </div>
        )}

        {!hasGenerated && !loading && (
          <p className="text-center text-zinc-700 text-sm">
            Press Enter or click Generate — no filters needed
          </p>
        )}

      </div>
    </div>
  );
}
