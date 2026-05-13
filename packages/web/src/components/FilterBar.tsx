import type { Genre, Era } from "@song-gen/shared";

const GENRES: { value: Genre; label: string }[] = [
  { value: "rock",       label: "Rock" },
  { value: "metal",      label: "Metal" },
  { value: "pop",        label: "Pop" },
  { value: "hip-hop",    label: "Hip-Hop" },
  { value: "r-and-b",    label: "R&B / Soul" },
  { value: "country",    label: "Country" },
  { value: "electronic", label: "Electronic" },
  { value: "reggae",     label: "Reggae" },
];

const ERAS: { value: Era; label: string }[] = [
  { value: "60s",   label: "60s" },
  { value: "70s",   label: "70s" },
  { value: "80s",   label: "80s" },
  { value: "90s",   label: "90s" },
  { value: "2000s", label: "2000s" },
  { value: "2010s", label: "2010s" },
  { value: "2020s", label: "2020s" },
];

interface Props {
  selectedGenres: string[];
  selectedEras: string[];
  onGenresChange: (v: string[]) => void;
  onErasChange: (v: string[]) => void;
}

function ChipGroup<T extends string>({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  selected: string[];
  onChange: (v: string[]) => void;
}) {
  const toggle = (v: T) =>
    onChange(selected.includes(v) ? selected.filter((s) => s !== v) : [...selected, v]);

  return (
    <div>
      <span className="text-sm font-medium text-zinc-400 block mb-2">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const active = selected.includes(o.value);
          return (
            <button
              key={o.value}
              onClick={() => toggle(o.value)}
              className={`px-3 py-1 rounded-full text-sm border transition-all ${
                active
                  ? "bg-violet-500 border-violet-500 text-white"
                  : "border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-300"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function FilterBar({ selectedGenres, selectedEras, onGenresChange, onErasChange }: Props) {
  return (
    <div className="space-y-4">
      <ChipGroup label="Filter by genre" options={GENRES} selected={selectedGenres} onChange={onGenresChange} />
      <ChipGroup label="Filter by era" options={ERAS} selected={selectedEras} onChange={onErasChange} />
    </div>
  );
}
