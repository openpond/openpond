"""Check a plain-language grader against labeled examples before attachment."""
from __future__ import annotations

import asyncio
import time
from typing import Any, Generator, TypedDict
from .errors import ProtocolError, PonderError
from .model_setup import _origin
from .transport import AsyncTransport, Transport
from .wire import JsonObject, canonical_json, canonical_sha256, validate


class JudgeExample(TypedDict):
    input: JsonObject
    output: str | JsonObject
    passed: bool


class CheckedGrader(TypedDict):
    id: str
    revision: int
    contentHash: str
    origin: str
    teamId: str


class JudgeCheckError(PonderError):
    def __init__(self, check: JsonObject):
        super().__init__("judge_check_failed")
        self.check = check


_LEARNING = "/v1/learning/"
_ATTACH = "/v1/model-projects/configuration/attach-grader"
_WIRE = {"media": "application/json", "response_limit": 16 * 1024**2, "request_limit": 1024**2}


def _tag(value: dict[str, Any]) -> dict[str, Any]:
    return {key: value[key] for key in ("id", "revision", "contentHash")}


def _judge_check(
    judge_id: str, model: str, rubric: str, examples: list[JudgeExample], max_spend_usd: float,
    team: str, origin: str,
) -> Generator[tuple[str, JsonObject] | None, Any, CheckedGrader]:
    if (not all(1 <= len(value) <= 500 for value in (judge_id, model)) or not 1 <= len(rubric) <= 20_000 or
        not 2 <= len(examples) <= 50 or not 0 < max_spend_usd <= 1000 or
        {example["passed"] for example in examples} != {False, True}):
        raise ProtocolError("invalid_judge_check")

    fields = dict.fromkeys((
        "description", "fields", "outputField", "expectedField", "expectedValue", "schema", "reference",
        "events", "code", "exportName", "timeout", "modelRevision", "reviewerRole", "learnedId", "learnedHash", "inputContract",
    ), "")
    fields.update({
        "name": judge_id, "kind": "model_judge", "rubric": rubric,
        "providerId": "openpond", "modelId": model, "temperature": "0", "minimum": "0", "maximum": "1",
    })
    fixtures = []
    for index, example in enumerate(examples, 1):
        output = example["output"]
        fixtures.append({
            "id": f"example-{index}", "name": f"Example {index}", "input": canonical_json(example["input"]),
            "output": canonical_json({"text": output} if isinstance(output, str) else output),
            "expectedOutput": "", "evaluatorContext": "", "artifactRefs": [], "runtimeEventRefs": [],
            "infrastructureError": "", "expectedStatus": "scored", "minimumScore": "0", "maximumScore": "1",
            "expectedPassed": "true" if example["passed"] else "false",
        })
    definition = {**fields, "fixtures": fixtures}
    draft_hash = canonical_sha256([judge_id, definition])
    draft_id = f"sdk-judge-{draft_hash}"

    def command(name: str, operation_id: str, **payload: Any):
        return (_LEARNING + "commands", {"scope": team, "command": {
            "action": name, "operationId": operation_id, **payload,
        }})

    def read(kind: str, id: str, revision: int | None = None):
        return (_LEARNING + "read", {"scope": team, "action": "get", "kind": kind, "id": id,
                                     **({"revision": revision} if revision is not None else {})})

    def receive(response: Any, operation_id: str) -> list[dict[str, Any]]:
        result = validate("LearningOperationResultSchema", response)
        if result["operationId"] != operation_id:
            raise ProtocolError("judge_operation_mismatch")
        return result["resources"]

    def checked(reward: dict[str, Any], check_id: str | None = None) -> CheckedGrader:
        implementation = reward.get("implementation", {})
        if (reward.get("id") != judge_id or implementation.get("kind") != "model_judge" or
            implementation.get("calibrationStatus") != "passed" or
            (check_id is not None and (reward.get("calibrationCheckRef") or {}).get("id") != check_id)):
            raise ProtocolError("judge_publication_mismatch")
        return {**_tag(reward), "teamId": team, "origin": origin}

    draft_op = "judge-draft:" + draft_hash
    saved = yield command("save_draft", draft_op, expectedRevision=0, draft={
        "id": draft_id, "targetKind": "reward", "targetId": judge_id, "baseRelease": None,
        "editorVersion": "openpond.modelsEditor.v1", "fields": definition,
    })
    draft = receive(saved, draft_op)[0]
    if draft.get("id") != draft_id or draft.get("targetId") != judge_id or draft.get("targetKind") != "reward":
        raise ProtocolError("judge_draft_mismatch")
    draft_ref = _tag(draft)
    latest = validate("AuthoringDraftSchema", (yield read("draft", draft_id)))
    ref = latest.get("publishedRelease")
    if latest["status"] == "published" and ref is not None:
        reward = validate("LearningResource_rewardSchema", (yield read("reward", ref["id"], ref["revision"])))
        if _tag(reward) != ref:
            raise ProtocolError("judge_publication_mismatch")
        return checked(reward)
    queue_hash = canonical_sha256([draft_ref, max_spend_usd])
    queue_op = "judge-check:" + queue_hash
    timeout_ms = 300_000
    queued = yield command("queue_reward_check", queue_op, draft=draft_ref, maximumSpendUsd=max_spend_usd, timeoutMs=timeout_ms)
    check = validate("RewardCheckRunSchema", receive(queued, queue_op)[0])
    check_id, deadline = check["id"], time.monotonic() + timeout_ms / 1_000
    while True:
        if check["id"] != check_id or check["draft"] != draft_ref or check["maximumSpendUsd"] != max_spend_usd:
            raise ProtocolError("judge_check_mismatch")
        if check["status"] == "completed" and check["matchesExpectations"]:
            break
        if check["status"] in ("completed", "failed", "cancelled") or time.monotonic() >= deadline:
            raise JudgeCheckError(check)
        yield None
        check = validate("RewardCheckRunSchema", (yield read("reward_check", check_id)))

    publish_op = "judge-publish:" + queue_hash
    published = yield command("publish_checked_reward", publish_op, draft=draft_ref, checkId=check_id, checkRevision=check["revision"])
    reward = next((item for item in receive(published, publish_op) if item.get("schemaVersion") == "openpond.rewardRelease.v1"), None)
    return checked(validate("LearningResource_rewardSchema", reward), check_id)


def _attachment(project: str, grader: CheckedGrader, team: str, origin: str) -> JsonObject:
    if grader["teamId"] != team or grader["origin"] != origin:
        raise ProtocolError("grader_scope_mismatch")
    return {"schemaVersion": "openpond.hostedModelRewardAttachment.v1",
            "modelProjectId": project, "candidateReward": validate("ModelProjectVersionedRefSchema", _tag(grader))}


def _verify_attachment(result: Any, project: str, grader: CheckedGrader) -> Any:
    try:
        model = validate("HostedModelProjectSummarySchema", result["project"])
        binding = validate("LearningResource_bindingSchema", result["binding"])
        if (model["portableProjectId"] != project or model["teamId"] != grader["teamId"] or
            model["trainingSetup"]["rewardBindingRef"] != _tag(binding) or
            not any(source["reward"] == _tag(grader) for source in binding["sources"])):
            raise ProtocolError("grader_attachment_mismatch")
        return {"project": model, "binding": binding}
    except (KeyError, TypeError, ProtocolError):
        raise ProtocolError("grader_attachment_mismatch", outcome_unknown=True) from None


def _binding_commands(grader: CheckedGrader, team: str, origin: str):
    if grader["teamId"] != team or grader["origin"] != origin:
        raise ProtocolError("grader_scope_mismatch")
    reward_ref = validate("ModelProjectVersionedRefSchema", _tag(grader))
    reward = yield (_LEARNING + "read", {
        "scope": team, "action": "get", "kind": "reward", "id": grader["id"], "revision": grader["revision"],
    })
    published = validate("LearningResource_rewardSchema", reward)
    if (_tag(published) != reward_ref or published["implementation"]["kind"] != "model_judge" or
        published["implementation"]["calibrationStatus"] != "passed"):
        raise ProtocolError("grader_binding_unchecked")
    key = canonical_sha256(reward_ref)
    binding_id = "sdk-binding-" + key
    operation_id = "sdk-binding:" + key
    result = yield (_LEARNING + "commands", {"scope": team, "command": {
        "action": "publish", "operationId": operation_id, "kind": "binding", "expectedRevision": 0,
        "content": {
            "schemaVersion": "openpond.rewardBinding.v1", "id": binding_id, "revision": 1,
            "sources": [{
                "graderId": "sdk-grader-" + key, "reward": reward_ref, "role": "training", "normalization": {"kind": "identity"},
                "weight": 1, "required": True, "hardGate": False, "privileged": True, "fixtureRefs": [],
            }],
            "aggregation": "weighted_mean", "unscorable": "exclude_optional_require_all_required",
        },
    }})
    response = validate("LearningOperationResultSchema", result)
    binding = validate("LearningResource_bindingSchema", response["resources"][0])
    if (response["operationId"] != operation_id or binding["id"] != binding_id or binding["revision"] != 1 or
        len(binding["sources"]) != 1 or binding["sources"][0]["reward"] != reward_ref):
        raise ProtocolError("grader_binding_mismatch")
    return _tag(binding)


def _run(transport: Transport, steps):
    result = None
    try:
        while True:
            step = steps.send(result)
            if step is None:
                time.sleep(1)
                result = None
            else:
                result = transport.request("POST", *step, **_WIRE)
    except StopIteration as completed:
        return completed.value


async def _run_async(transport: AsyncTransport, steps):
    result = None
    try:
        while True:
            step = steps.send(result)
            if step is None:
                await asyncio.sleep(1)
                result = None
            else:
                result = await transport.request("POST", *step, **_WIRE)
    except StopIteration as completed:
        return completed.value


class Judge:
    def __init__(self, transport: Transport, id: str, model: str, rubric: str):
        self._transport = transport
        self._definition = id.strip(), model.strip(), rubric.strip()

    def check(self, *, examples: list[JudgeExample], max_spend_usd: float) -> CheckedGrader:
        team = self._transport.resolve_team()
        steps = _judge_check(*self._definition, examples, max_spend_usd, team, _origin(self._transport.base_url))
        return _run(self._transport, steps)


class AsyncJudge:
    def __init__(self, transport: AsyncTransport, id: str, model: str, rubric: str):
        self._transport = transport
        self._definition = id.strip(), model.strip(), rubric.strip()

    async def check(self, *, examples: list[JudgeExample], max_spend_usd: float) -> CheckedGrader:
        team = await self._transport.resolve_team()
        steps = _judge_check(*self._definition, examples, max_spend_usd, team, _origin(self._transport.base_url))
        return await _run_async(self._transport, steps)


class Graders:
    def __init__(self, transport: Transport):
        self._transport = transport

    def judge(self, *, id: str, model: str, rubric: str) -> Judge:
        return Judge(self._transport, id, model, rubric)

    def bind(self, grader: CheckedGrader):
        return _run(self._transport, _binding_commands(grader, self._transport.resolve_team(), _origin(self._transport.base_url)))

    def add_grader(self, model_project_id: str, grader: CheckedGrader):
        request = _attachment(model_project_id, grader, self._transport.resolve_team(), _origin(self._transport.base_url))
        return _verify_attachment(self._transport.request("POST", _ATTACH, request, **_WIRE), model_project_id, grader)


class AsyncGraders:
    def __init__(self, transport: AsyncTransport):
        self._transport = transport

    def judge(self, *, id: str, model: str, rubric: str) -> AsyncJudge:
        return AsyncJudge(self._transport, id, model, rubric)

    async def bind(self, grader: CheckedGrader):
        team = await self._transport.resolve_team()
        return await _run_async(self._transport, _binding_commands(grader, team, _origin(self._transport.base_url)))

    async def add_grader(self, model_project_id: str, grader: CheckedGrader):
        request = _attachment(model_project_id, grader, await self._transport.resolve_team(), _origin(self._transport.base_url))
        result = await self._transport.request("POST", _ATTACH, request, **_WIRE)
        return _verify_attachment(result, model_project_id, grader)
