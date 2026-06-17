import { describe, it, expect } from "vitest";
import { groupIntakeResults } from "@/lib/intake";

describe("groupIntakeResults", () => {
  it("groups extracted items by survey+subdivision", () => {
    const { groups, needsAttention } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.9, status: "extracted" },
      { id: "b", original_filename: "2.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.8, status: "extracted" },
      { id: "c", original_filename: "3.pdf", survey_number: "14", subdivisions: ["2"], confidence: 0.7, status: "extracted" },
    ]);
    expect(needsAttention).toHaveLength(0);
    const key = (g: any) => `${g.survey_number}/${g.subdivision ?? ""}`;
    const map = Object.fromEntries(groups.map((g) => [key(g), g.items.map((i: any) => i.id).sort()]));
    expect(map["12/3"]).toEqual(["a", "b"]);
    expect(map["14/2"]).toEqual(["c"]);
  });

  it("routes no-survey and failed items to needs-attention", () => {
    const { groups, needsAttention } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: null, subdivisions: [], confidence: 0.9, status: "needs_attention" },
      { id: "b", original_filename: "2.pdf", survey_number: "12", subdivisions: ["3"], confidence: 0.9, status: "failed" },
    ]);
    expect(groups).toHaveLength(0);
    expect(needsAttention.map((i) => i.id).sort()).toEqual(["a", "b"]);
  });

  it("files a multi-subdivision item under each subdivision", () => {
    const { groups } = groupIntakeResults([
      { id: "a", original_filename: "1.pdf", survey_number: "12", subdivisions: ["1A", "2"], confidence: 0.9, status: "extracted" },
    ]);
    expect(groups.map((g) => `${g.survey_number}/${g.subdivision}`).sort()).toEqual(["12/1A", "12/2"]);
  });
});
