import type { ArtistSummary } from "@song-gen/shared";

const GENRE_COLORS: Record<string, string> = {
  rock:       "bg-orange-950 text-orange-400",
  metal:      "bg-zinc-800 text-zinc-300",
  pop:        "bg-pink-950 text-pink-400",
  "hip-hop":  "bg-yellow-950 text-yellow-400",
  "r-and-b":  "bg-purple-950 text-purple-400",
  country:    "bg-amber-950 text-amber-400",
  electronic: "bg-cyan-950 text-cyan-400",
  reggae:     "bg-green-950 text-green-400",
  other:      "bg-zinc-800 text-zinc-400",
};

interface Props {
  artists: ArtistSummary[];
  selected: string[];
  onChange: (next: string[]) => void;
}

export function ArtistPicker({ artists, selected, onChange }: Props) {
  const toggle = (slug: string) =>
    onChange(
      selected.includes(slug)
        ? selected.filter((s) => s !== slug)
        : [...selected, slug]
    );

  const clearAll = () => onChange([]);

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm font-medium text-zinc-400">Filter by artist</span>
        {selected.length > 0 && (
          <button
            onClick={clearAll}
            className="text-xs text-zinc-500 hover:text-zinc-300 transition-colors"
          >
            Clear ({selected.length})
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {artists.map((a) => {
          const active = selected.includes(a.slug);
          const genreColor = GENRE_COLORS[a.genre] ?? GENRE_COLORS.other!;
          return (
            <button
              key={a.slug}
              onClick={() => toggle(a.slug)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-all ${
                active
                  ? "bg-rose-500 border-rose-500 text-white shadow-lg shadow-rose-500/20"
                  : `${genreColor} border-transparent hover:border-zinc-600`
              }`}
            >
              {a.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
