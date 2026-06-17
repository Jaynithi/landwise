"""
Focused prompt + schema for INTAKE extraction: survey number + subdivisions ONLY.
Distilled from prompts/sale_deed_prompts.py and prompts/ec_prompts.py, but
deliberately narrow — we do not extract location, parties, dates, or extent here.
"""

SURVEY_EXTRACTION_PROMPT = """
You are reading a single Tamil Nadu land document (sale deed, EC, patta, or sketch).

Extract ONLY the land identification:
1. The PRIMARY survey number this document is about (as written, e.g. "12/3", "63").
2. EVERY sub-division number associated with that survey number in this document
   (e.g. "1A", "2", "4B"). If none are stated, return an empty list.
3. The page number where you found the survey number (1-based), if identifiable.
4. A confidence score between 0 and 1 for how certain you are of the survey number.

Rules:
- Do NOT extract district, taluk, village, owner names, dates, extent, or value.
- If the document states no survey number at all, return survey_number as null
  and confidence below 0.5.
- Prefer the survey number in the property SCHEDULE over any incidental mention.
Return JSON only.
""".strip()

SURVEY_EXTRACTION_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "survey_number": {"type": "STRING", "nullable": True},
        "subdivisions": {"type": "ARRAY", "items": {"type": "STRING"}},
        "page_number": {"type": "INTEGER", "nullable": True},
        "confidence": {"type": "NUMBER"},
    },
    "required": ["survey_number", "subdivisions", "confidence"],
}
