"""Tables import and expose the expected columns (no DB connection)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common.landwise_models import IntakeBatch, IntakeItem


def test_intake_batch_table_and_columns():
    assert IntakeBatch.__tablename__ == "intake_batches"
    cols = set(IntakeBatch.__table__.columns.keys())
    assert {"id", "project_id", "status", "created_by", "created_at"} <= cols


def test_intake_item_table_and_columns():
    assert IntakeItem.__tablename__ == "intake_items"
    cols = set(IntakeItem.__table__.columns.keys())
    assert {
        "id", "batch_id", "original_filename", "storage_key", "file_content",
        "checksum_sha256", "survey_number", "subdivisions", "confidence",
        "page_number", "status", "error_message", "assigned_survey",
        "assigned_subdivisions",
    } <= cols


def test_intake_item_status_default_is_pending():
    assert IntakeItem.__table__.columns["status"].default.arg == "pending"


def test_intake_batch_status_default_is_extracting():
    assert IntakeBatch.__table__.columns["status"].default.arg == "extracting"
