import { useState } from "react";
import { Copy, Trash2, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import type { SlipEntry } from "@/lib/matches-api";
import { savePredictionSlot, verifyAdminPasscode } from "@/lib/ace";

interface PrecisionSlipPanelProps {
  entries: SlipEntry[];
  onUpdateEntry: (matchId: string, patch: Partial<SlipEntry>) => void;
  onRemoveEntry: (matchId: string) => void;
  onClearSlip: () => void;
  onPublishedToFeed?: () => void;
}

export function PrecisionSlipPanel({
  entries,
  onUpdateEntry,
  onRemoveEntry,
  onClearSlip,
  onPublishedToFeed,
}: PrecisionSlipPanelProps) {
  const [showPublishBox, setShowPublishBox] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [publishing, setPublishing] = useState(false);

  const combinedOdds = entries.reduce((acc, item) => {
    const val = parseFloat(item.odds);
    return Number.isFinite(val) && val > 1 ? acc * val : acc;
  }, 1);

  const avgConfidence =
    entries.length > 0
      ? Math.round(entries.reduce((acc, i) => acc + i.confidence, 0) / entries.length)
      : 0;

  async function handleCopySlip() {
    if (entries.length === 0) return;
    const lines = entries.map((e, idx) => {
      const kickoff = new Date(e.kickoffIso).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      return `${idx + 1}. ${e.homeName} vs ${e.awayName} (${e.leagueName} · ${kickoff})\n   Call: ${e.selection} | Correct Score: ${e.exactScore} | Odds: ${e.odds} | Confidence: ${e.confidence}%${e.note ? `\n   Thesis: ${e.note}` : ""}`;
    });
    const text = `ACE TRADING — TRADE SLIP\nCombined Odds: ${combinedOdds.toFixed(2)}\n\n${lines.join("\n\n")}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Precision slip copied to clipboard");
    } catch {
      toast.error("Could not access clipboard");
    }
  }

  async function handlePublishToSupabase(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) {
      toast.error("Enter your admin passcode to publish to Supabase slots");
      return;
    }
    if (entries.length === 0) return;

    setPublishing(true);
    try {
      const valid = await verifyAdminPasscode(passcode.trim());
      if (!valid) {
        toast.error("Invalid admin passcode");
        return;
      }

      const topFive = entries.slice(0, 5);
      for (let i = 0; i < topFive.length; i++) {
        const entry = topFive[i];
        const kickoff = new Date(entry.kickoffIso).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        await savePredictionSlot(passcode.trim(), {
          slot: i + 1,
          published: true,
          teamA: entry.homeName,
          teamB: entry.awayName,
          league: entry.leagueName,
          kickoff,
          odds: entry.odds || "1.85",
          tip: `${entry.selection}${entry.exactScore ? ` (${entry.exactScore})` : ""}`,
          confidence: Math.min(99, Math.max(50, Math.round(entry.confidence))),
          adZoneId: "",
          adUrl: "",
        });
      }

      toast.success(`Published ${topFive.length} precision picks to your live Supabase feed`);
      setShowPublishBox(false);
      onPublishedToFeed?.();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to publish to Supabase feed",
      );
    } finally {
      setPublishing(false);
    }
  }

  if (entries.length === 0) {
    return (
      <div className="p-6 text-center">
        <p className="font-display text-sm font-semibold text-foreground">
          Your Precision Slip is empty
        </p>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          Add matches from the daily slate or adopt a tactical dossier call to customize
          your exact market, projected scoreline, odds, and analytical thesis.
        </p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-border">
      {/* Summary Strip */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
        <div className="font-mono text-xs tabular-nums">
          <span className="text-muted-foreground">{entries.length} legs · Acca </span>
          <span className="font-semibold text-gold">{combinedOdds.toFixed(2)}</span>
          <span className="text-muted-foreground"> · Avg {avgConfidence}%</span>
        </div>
        <button
          type="button"
          onClick={onClearSlip}
          className="cursor-pointer text-xs text-muted-foreground hover:text-destructive"
        >
          Clear All
        </button>
      </div>

      {/* Editable Legs */}
      <div className="divide-y divide-border">
        {entries.map((entry) => (
          <div key={entry.matchId} className="space-y-2.5 p-4 sm:px-5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {entry.homeName} vs {entry.awayName}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {entry.leagueName}
                </p>
              </div>
              <button
                type="button"
                aria-label="Remove match from slip"
                onClick={() => onRemoveEntry(entry.matchId)}
                className="cursor-pointer rounded p-1 text-muted-foreground hover:bg-secondary hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-muted-foreground">Precision Market</span>
                <input
                  type="text"
                  value={entry.selection}
                  onChange={(e) =>
                    onUpdateEntry(entry.matchId, { selection: e.target.value })
                  }
                  className="h-8 w-full rounded border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
              </label>

              <div className="grid grid-cols-3 gap-1.5">
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">Score</span>
                  <input
                    type="text"
                    value={entry.exactScore}
                    onChange={(e) =>
                      onUpdateEntry(entry.matchId, { exactScore: e.target.value })
                    }
                    className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-xs tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">Odds</span>
                  <input
                    type="text"
                    value={entry.odds}
                    onChange={(e) =>
                      onUpdateEntry(entry.matchId, { odds: e.target.value })
                    }
                    className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-xs tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-muted-foreground">Conf %</span>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={entry.confidence}
                    onChange={(e) =>
                      onUpdateEntry(entry.matchId, {
                        confidence: Number(e.target.value) || 50,
                      })
                    }
                    className="h-8 w-full rounded border border-border bg-background px-2 font-mono text-xs tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </label>
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-muted-foreground">Tactical Thesis</span>
              <input
                type="text"
                value={entry.note}
                placeholder="Key edge, lineup note, or invalidation condition..."
                onChange={(e) => onUpdateEntry(entry.matchId, { note: e.target.value })}
                className="h-8 w-full rounded border border-border bg-background px-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
            </label>
          </div>
        ))}
      </div>

      {/* Actions */}
      <div className="space-y-3 p-4 sm:px-5">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCopySlip()}
            className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-secondary px-3 text-xs font-medium text-foreground hover:bg-accent"
          >
            <Copy className="size-3.5" />
            <span>Copy Slip</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPublishBox((v) => !v)}
            className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <UploadCloud className="size-3.5" />
            <span>Push to Live Feed</span>
          </button>
        </div>

        {showPublishBox ? (
          <form onSubmit={handlePublishToSupabase} className="space-y-2 border-t border-border pt-3">
            <p className="text-[11px] text-muted-foreground">
              Pushes up to your first 5 precision legs into your live Supabase{" "}
              <span className="font-mono">ace_prediction_slots</span> table.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Admin passcode"
                className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
              <button
                type="submit"
                disabled={publishing}
                className="h-9 cursor-pointer whitespace-nowrap rounded-md bg-gold px-4 text-xs font-semibold text-gold-foreground hover:opacity-90 disabled:opacity-60"
              >
                {publishing ? "Publishing…" : "Confirm"}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}
