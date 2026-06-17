import os
import sys
import json

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from api.landwise.router import build_stream_event


def test_build_stream_event_is_single_json_line():
    line = build_stream_event("sub_log", message="Extracting doc1.pdf")
    assert line.endswith("\n")
    parsed = json.loads(line)
    assert parsed["type"] == "sub_log"
    assert parsed["message"] == "Extracting doc1.pdf"


def test_build_stream_event_result_carries_payload():
    line = build_stream_event("result", data={"batch_id": "b1", "items": []})
    parsed = json.loads(line)
    assert parsed["type"] == "result"
    assert parsed["data"]["batch_id"] == "b1"


from api.landwise.router import serialize_intake_item


class _FakeItem:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def test_serialize_intake_item_shape():
    item = _FakeItem(
        id="i1", original_filename="deed.pdf", survey_number="12",
        subdivisions=["3"], confidence=0.9, status="extracted",
    )
    out = serialize_intake_item(item)
    assert out == {
        "id": "i1", "original_filename": "deed.pdf",
        "survey_number": "12", "subdivisions": ["3"],
        "confidence": 0.9, "status": "extracted",
    }
