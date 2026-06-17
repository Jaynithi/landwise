import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { UploadCloud, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { landwiseApi } from "@/lib/landwise-api";
import type { IntakeItem } from "@/lib/intake";
import { SegregationReview } from "./SegregationReview";

type Phase = "select" | "extracting" | "review";

export function BulkIntakeDialog({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>("select");
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState<string[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [items, setItems] = useState<IntakeItem[]>([]);

  const reset = () => {
    setPhase("select"); setFiles([]); setProgress([]); setBatchId(null); setItems([]);
  };

  const handleUpload = async () => {
    if (!files.length) return;
    setPhase("extracting");
    setProgress([]);
    try {
      const response = await landwiseApi.intakeUpload(projectId, files);
      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const data = JSON.parse(line);
          if (data.type === "sub_log") {
            setProgress((p) => [...p, data.message]);
          } else if (data.type === "result") {
            setBatchId(data.data.batch_id);
            setItems(data.data.items as IntakeItem[]);
            setPhase("review");
          } else if (data.type === "error") {
            throw new Error(data.message);
          }
        }
      }
    } catch (err: any) {
      toast.error("Extraction failed", { description: err?.message || "Error" });
      setPhase("select");
    }
  };

  const handleCommitted = () => {
    queryClient.invalidateQueries({ queryKey: ["parcels", projectId] });
    setIsOpen(false);
    reset();
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(o) => { setIsOpen(o); if (!o) reset(); }}
    >
      <DialogTrigger asChild>
        <Button
          size="sm"
          className="bg-indigo-600 hover:bg-indigo-700 text-white gap-1 font-bold text-[11px] h-7 px-2.5 shadow-sm shadow-indigo-600/20"
        >
          <UploadCloud className="w-3 h-3" /> Upload Documents
        </Button>
      </DialogTrigger>
      <DialogContent className="bg-white border-slate-200 text-slate-900 max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-black">Upload &amp; Auto-Register Surveys</DialogTitle>
          <DialogDescription>
            Drop your documents — we extract the survey number &amp; subdivisions and group them into surveys for you.
          </DialogDescription>
        </DialogHeader>

        {phase === "select" && (
          <div className="space-y-4 py-2">
            <label className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed border-slate-300 rounded-xl cursor-pointer hover:border-indigo-400 hover:bg-slate-50 transition">
              <UploadCloud className="w-8 h-8 text-slate-400 mb-2" />
              <span className="text-sm text-slate-600 font-medium">Click to choose PDF documents</span>
              <span className="text-xs text-slate-400">{files.length ? `${files.length} file(s) selected` : "Multiple files supported"}</span>
              <input
                type="file"
                accept=".pdf,application/pdf"
                multiple
                className="hidden"
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>
            <Button
              onClick={handleUpload}
              disabled={!files.length}
              className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
            >
              Extract &amp; Segregate
            </Button>
          </div>
        )}

        {phase === "extracting" && (
          <div className="py-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" /> Extracting survey numbers…
            </div>
            <ul className="text-xs text-slate-500 space-y-1 max-h-48 overflow-y-auto">
              {progress.map((m, idx) => <li key={idx}>• {m}</li>)}
            </ul>
          </div>
        )}

        {phase === "review" && batchId && (
          <SegregationReview batchId={batchId} items={items} onCommitted={handleCommitted} />
        )}
      </DialogContent>
    </Dialog>
  );
}
