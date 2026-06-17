import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Defensively coerce a `match_count` value from the validator into a plain
 * integer. The validator prompt's schema description for this field was
 * historically free-form, so Gemini occasionally emits strings like
 * `"9 / 9"` or `"8 of 9 fields passed"` instead of a number. Rendering
 * those verbatim as `{match_count}/{total}` produced pills like
 * "9/9/9 98%" or "8 / 9 fields/9 85%" all over the Document Analysis tab.
 *
 * Strategy:
 *   1. If already a finite number → return it.
 *   2. If a string → extract the first integer.
 *   3. If still unknown AND comparisons is provided → count MATCHED entries.
 *   4. Final clamp: never report more matched fields than exist.
 */
export function coerceMatchCount(
  raw: unknown,
  comparisons?: Array<{ status?: string }>,
  totalOverride?: number,
): number {
  const total =
    typeof totalOverride === "number" && Number.isFinite(totalOverride)
      ? totalOverride
      : comparisons?.length ?? 0;

  let n = 0;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    n = raw;
  } else if (typeof raw === "string") {
    const m = raw.match(/\d+/);
    n = m ? parseInt(m[0], 10) : 0;
  }
  if (!n && comparisons && comparisons.length > 0) {
    n = comparisons.filter(c => /^MATCHED/i.test((c?.status || "").trim())).length;
  }
  if (n < 0) n = 0;
  if (total > 0 && n > total) n = total;
  return n;
}
