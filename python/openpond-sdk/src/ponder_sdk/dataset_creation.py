"""Verify the retained receipt returned by Dataset creation."""
from typing import Any, cast

from . import models
from .errors import ProtocolError
from .wire import validate


DATASET_CREATE_PATH = "/v1/dataset-workspaces"


def created_dataset(value: Any, *, team_id: str, dataset_id: str, name: str) -> models.DatasetWorkspaceReceipt:
    try:
        receipt = validate("DatasetWorkspaceReceiptSchema", value)
        draft = receipt["workspace"]["draft"]
        if (
            receipt["teamId"] != team_id or receipt["datasetId"] != dataset_id or receipt["revision"] != 1
            or draft["profileId"] != team_id or draft["id"] != dataset_id or draft["revision"] != 1
            or draft["status"] != "draft" or draft["name"] != name or receipt["publication"] is not None
        ):
            raise ValueError
        return cast(models.DatasetWorkspaceReceipt, receipt)
    except (ProtocolError, ValueError):
        raise ProtocolError("dataset_create_receipt_mismatch", outcome_unknown=True) from None
