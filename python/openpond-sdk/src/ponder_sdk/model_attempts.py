"""Record external runs and submit later outcomes for a retained attempt."""
from __future__ import annotations

import re
from typing import Any, Literal, TypedDict, cast
from typing_extensions import NotRequired

from .errors import ProtocolError
from .model_setup import _origin
from .product_models import ModelBinding, ProductModel, AsyncProductModel
from .transport import Transport, AsyncTransport
from .wire import JsonObject


class AttemptTask(TypedDict):
    id: str
    input: JsonObject


class ExternalModelAttempt(TypedDict):
    id: str
    task: AttemptTask
    output: JsonObject
    trace: NotRequired[list[JsonObject]]


class AttemptReceipt(TypedDict):
    schemaVersion: Literal["openpond.modelAttemptReceipt.v1"]
    attemptId: str
    datasetId: str
    taskId: str
    modelProjectId: str
    requestId: str | None
    receivedAt: str


class AttemptFeedback(TypedDict):
    attemptId: str
    eventId: str
    expectedOutput: JsonObject


class AttemptFeedbackReceipt(TypedDict):
    schemaVersion: Literal["openpond.modelAttemptFeedback.v1"]
    attemptId: str
    eventId: str
    expectedOutput: JsonObject
    datasetId: str
    taskId: str | None
    collection: Literal["pending", "saved"]
    receivedAt: str


_PATH = "/v1/model-projects/configuration/"
_LIMITS = {"media": "application/json", "request_limit": 128 * 1024}


def _attempt_id(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"attempt:(pinf_[A-Za-z0-9-]{8,191}|external:[a-f0-9]{64})", value):
        raise ProtocolError("invalid_attempt_id")
    return value


def _verify_receipt(value: Any) -> AttemptReceipt:
    if (not isinstance(value, dict) or value.get("schemaVersion") != "openpond.modelAttemptReceipt.v1" or
        not all(isinstance(value.get(key), str) and value[key] for key in ("datasetId", "taskId", "modelProjectId", "receivedAt")) or
        value.get("requestId") is not None):
        raise ProtocolError("model_attempt_receipt_mismatch", outcome_unknown=True)
    _attempt_id(value.get("attemptId"))
    return cast(AttemptReceipt, value)


def _submit_feedback(value: Any, request: AttemptFeedback) -> AttemptFeedbackReceipt:
    if (not isinstance(value, dict) or value.get("schemaVersion") != "openpond.modelAttemptFeedback.v1" or
        any(value.get(key) != request[key] for key in ("attemptId", "eventId", "expectedOutput")) or
        value.get("collection") not in ("pending", "saved") or
        not isinstance(value.get("datasetId"), str) or not isinstance(value.get("receivedAt"), str) or
        (value.get("taskId") is not None and not isinstance(value["taskId"], str))):
        raise ProtocolError("model_feedback_receipt_mismatch", outcome_unknown=True)
    return cast(AttemptFeedbackReceipt, value)


def _inspect(value: Any, attempt_id: str, event_id: str | None) -> JsonObject:
    if (not isinstance(value, dict) or value.get("attemptId") != attempt_id or
        value.get("collection") not in ("pending", "saved", "unavailable")):
        raise ProtocolError("model_attempt_receipt_mismatch")
    feedback = value.get("feedback")
    if feedback is not None and (not isinstance(feedback, dict) or feedback.get("eventId") != event_id or feedback.get("attemptId") != attempt_id):
        raise ProtocolError("model_feedback_receipt_mismatch")
    return value


class Attempts:
    def __init__(self, transport: Transport):
        self._transport = transport

    def _call(self, action: str, body: Any) -> Any:
        _origin(self._transport.base_url)
        self._transport.resolve_team()
        return self._transport.request("POST", _PATH + action, body, **_LIMITS)

    def record(self, model_project_id: str, attempt: ExternalModelAttempt) -> AttemptReceipt:
        return _verify_receipt(self._call("record-attempt", {**attempt, "modelProjectId": model_project_id}))

    def feedback(self, request: AttemptFeedback) -> AttemptFeedbackReceipt:
        _attempt_id(request["attemptId"])
        return _submit_feedback(self._call("attempt-feedback", request), request)

    def inspect(self, attempt_id: str, *, event_id: str | None = None) -> JsonObject:
        request = {"attemptId": _attempt_id(attempt_id), **({"eventId": event_id} if event_id is not None else {})}
        return _inspect(self._call("read-attempt", request), attempt_id, event_id)


class AsyncAttempts:
    def __init__(self, transport: AsyncTransport):
        self._transport = transport

    async def _call(self, action: str, body: Any) -> Any:
        _origin(self._transport.base_url)
        await self._transport.resolve_team()
        return await self._transport.request("POST", _PATH + action, body, **_LIMITS)

    async def record(self, model_project_id: str, attempt: ExternalModelAttempt) -> AttemptReceipt:
        return _verify_receipt(await self._call("record-attempt", {**attempt, "modelProjectId": model_project_id}))

    async def feedback(self, request: AttemptFeedback) -> AttemptFeedbackReceipt:
        _attempt_id(request["attemptId"])
        return _submit_feedback(await self._call("attempt-feedback", request), request)

    async def inspect(self, attempt_id: str, *, event_id: str | None = None) -> JsonObject:
        request = {"attemptId": _attempt_id(attempt_id), **({"eventId": event_id} if event_id is not None else {})}
        return _inspect(await self._call("read-attempt", request), attempt_id, event_id)


class CapturingModel(ProductModel):
    def __init__(self, transport: Transport, binding: str | ModelBinding, base_url: str, api_key: str, *, scope_serving: bool):
        super().__init__(transport, binding, base_url, api_key, scope_serving=scope_serving)
        self._attempts = Attempts(transport)

    def record_attempt(self, attempt: ExternalModelAttempt) -> AttemptReceipt:
        return self._attempts.record(self.id, attempt)


class AsyncCapturingModel(AsyncProductModel):
    def __init__(self, transport: AsyncTransport, binding: str | ModelBinding, base_url: str, api_key: str, *, scope_serving: bool):
        super().__init__(transport, binding, base_url, api_key, scope_serving=scope_serving)
        self._attempts = AsyncAttempts(transport)

    async def record_attempt(self, attempt: ExternalModelAttempt) -> AttemptReceipt:
        return await self._attempts.record(self.id, attempt)
