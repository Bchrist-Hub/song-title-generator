import { useState } from "react";
import type { CombinationResult } from "@song-gen/shared";

interface Props {
  combo: CombinationResult;
  index?: number;
}

function ScoreBadge({ score }: { score: number }) {
  let label: string;
  let cls: string;
  if (score >= 90) {
    label = "Perfect match";
    cls = "text-rose-400 bg-rose-500/10 border-rose-500/20";
  } else if (score >= 80) {
    label = "Great match";
    cls = "text-amber-400 bg-amber-500/10 border-amber-500/20";
  } else {
    label = "Good match";
    cls = "text-zinc-400 bg-zinc-700/40 border-zinc-600/20";
  }
  return (
    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${cls}`}>
      {label}
    </span>
  );
}

export function ResultCard({ combo, index = 0 }: Props) {
  const [copied, setCopied] = useState(false);

  const isSameArtist = combo.prefix.artist === combo.suffix.artist;
  const attribution = isSameArtist
    ? combo.prefix.artist
    : `${combo.prefix.artist} × ${combo.suffix.artist}`;

  const copy = async () => {
    await navigator.clipboard.writeText(combo.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const share = async () => {
    const shareText = `"${combo.text}" — ${attribution}`;
    if (navigator.share) {
      await navigator.share({ text: shareText }).catch(() => null);
    } else {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className="result-card-enter bg-zinc-900 rounded-2xl p-6 border border-zinc-800 hover:border-zinc-700 transition-colors"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-3 mb-3">
        <p className="text-2xl sm:text-3xl font-black tracking-tight leading-tight text-white">
          {combo.text}
        </p>
        <div className="flex-shrink-0 sm:mt-1">
          <ScoreBadge score={combo.score} />
        </div>
      </div>
      <p className="text-rose-400 font-semibold text-sm mb-1">{attribution}</p>
      <p className="text-zinc-500 text-xs">
        &ldquo;{combo.prefix.song}&rdquo; + &ldquo;{combo.suffix.song}&rdquo;
      </p>
      <div className="flex gap-2 mt-4">
        <button
          onClick={copy}
          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white transition-colors"
        >
          {copied ? "Copied!" : "Copy"}
        </button>
        <button
          onClick={share}
          className="px-3 py-1.5 rounded-lg text-sm font-medium bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white transition-colors"
        >
          Share
        </button>
      </div>
    </div>
  );
}

export function ResultCardSkeleton({ index = 0 }: { index?: number }) {
  return (
    <div
      className="result-card-enter bg-zinc-900 rounded-2xl p-6 border border-zinc-800"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <div className="skeleton h-8 w-3/4 mb-3" />
      <div className="skeleton h-4 w-1/3 mb-1" />
      <div className="skeleton h-3 w-1/2 mt-1" />
      <div className="flex gap-2 mt-4">
        <div className="skeleton h-8 w-16" />
        <div className="skeleton h-8 w-16" />
      </div>
    </div>
  );
}
