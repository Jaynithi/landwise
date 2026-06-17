import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FileText, AlertTriangle, Layers } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { landwiseApi } from "@/lib/landwise-api";
import { groupIntakeResults, type IntakeItem } from "@/lib/intake";

export function SegregationReview({
  batchId,
  items,
  onCommitted,
}: {
  batchId: string;
  items: IntakeItem[];
  onCommitted: () => void;
}) {
  const { groups, needsAttention } = useMemo(() => groupIntakeResults(items), [items]);
  const [isCommitting, setIsCommitting] = useState(false);

  const handleCommit = async () => {
    setIsCommitting(true);
    try {
      const payload = {
        groups: groups.map((g) => ({
          survey_number: g.survey_number,
          subdivision: g.subdivision,
          item_ids: g.items.map((i) => i.id),
        })),
      };
      const res = await landwiseApi.commitIntake(batchId, payload);
      toast.success("Surveys created", {
        description: `${res.created_parcels?.length ?? 0} survey(s) registered from your documents.`,
      });
      onCommitted();
    } catch (err: any) {
      toast.error("Commit failed", { description: err?.response?.data?.detail || "Error" });
    } finally {
      setIsCommitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3 max-h-[55vh] overflow-y-auto pr-1">
        {groups.map((g) => (
          <div key={`${g.survey_number}/${g.subdivision ?? ""}`} className="border border-slate-200 rounded-xl p-3 bg-white">
            <div className="flex items-center gap-2 mb-2">
              <Layers className="w-4 h-4 text-indigo-600" />
              <h4 className="text-sm font-bold text-slate-900">
                SN {g.survey_number}{g.subdivision ? `/${g.subdivision}` : ""}
              </h4>
              <Badge variant="secondary" className="ml-auto">{g.items.length} doc(s)</Badge>
            </div>
            <ul className="space-y-1">
              {g.items.map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-xs text-slate-600">
                  <FileText className="w-3 h-3 text-slate-400" />
                  <span className="truncate">{i.original_filename}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {needsAttention.length > 0 && (
          <div className="border border-amber-200 bg-amber-50 rounded-xl p-3">
            <div className="flex items-center gap-2 mb-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h4 className="text-sm font-bold text-amber-800">Needs attention ({needsAttention.length})</h4>
            </div>
            <p className="text-[11px] text-amber-700 mb-2">
              No survey number found or low confidence. Register these manually after import.
            </p>
            <ul className="space-y-1">
              {needsAttention.map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-xs text-amber-800">
                  <FileText className="w-3 h-3" />
                  <span className="truncate">{i.original_filename}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <Button
        onClick={handleCommit}
        disabled={isCommitting || groups.length === 0}
        className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
      >
        {isCommitting ? "Creating…" : `Create ${groups.length} survey${groups.length === 1 ? "" : "s"}`}
      </Button>
    </div>
  );
}
