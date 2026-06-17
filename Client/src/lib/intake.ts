export interface IntakeItem {
  id: string;
  original_filename: string;
  survey_number: string | null;
  subdivisions: string[];
  confidence: number;
  status: "pending" | "extracting" | "extracted" | "failed" | "needs_attention";
}

export interface IntakeGroup {
  survey_number: string;
  subdivision: string | null;
  items: IntakeItem[];
}

export interface IntakeBatchState {
  batch_id: string;
  status: string;
  groups: { survey_number: string; subdivision: string | null; item_ids: string[] }[];
  needs_attention: IntakeItem[];
  items: IntakeItem[];
}

const CONFIDENCE_THRESHOLD = 0.5;

function normalizeSurvey(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = value.replace(/\s*[-/]\s*/g, "/").replace(/\s+/g, " ").trim();
  return s || null;
}

/** Mirror of the backend group_items: group by survey/subdivision, route the rest to needs-attention. */
export function groupIntakeResults(items: IntakeItem[]): {
  groups: IntakeGroup[];
  needsAttention: IntakeItem[];
} {
  const groups = new Map<string, IntakeGroup>();
  const needsAttention: IntakeItem[] = [];

  for (const item of items) {
    const survey = normalizeSurvey(item.survey_number);
    if (item.status !== "extracted" || !survey || (item.confidence ?? 0) < CONFIDENCE_THRESHOLD) {
      needsAttention.push(item);
      continue;
    }
    const subs = (item.subdivisions ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean);
    const buckets = subs.length ? subs : [null];
    for (const sub of buckets) {
      const key = `${survey}/${sub ?? ""}`;
      if (!groups.has(key)) groups.set(key, { survey_number: survey, subdivision: sub, items: [] });
      groups.get(key)!.items.push(item);
    }
  }

  return { groups: Array.from(groups.values()), needsAttention };
}
