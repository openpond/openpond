"""Configure a hosted Model through the same reviewed envelope as TypeScript."""
from __future__ import annotations

import re
from typing import Any, Literal, TypedDict, cast
from typing_extensions import NotRequired
from urllib.parse import urlsplit
from . import inputs, models
from .errors import PonderError, ProtocolError
from .training import Training, AsyncTraining
from .wire import JsonObject, canonical_sha256, validate


class Holdout(TypedDict):
    release: inputs.ModelProjectVersionedRef
    split: Literal["validation", "frozen_eval"]


class TrainingSettings(TypedDict):
    method: Literal["grpo", "sft"]
    adapter: Literal["lora"]
    continuation: NotRequired[Literal["shared", "stacked", "merged"]]
    overrides: NotRequired[JsonObject]
    recipe: NotRequired[JsonObject]


class LearningSettings(TypedDict):
    schedule: Literal["nightly", "approved_count"]
    minApprovedExamples: int
    maxSpendPerUpdateUsd: float
    maxSpendPerDayUsd: float
    localTime: NotRequired[str]
    timeZone: NotRequired[str]


class _ModelSetupFields(TypedDict):
    id: str
    name: str
    objective: NotRequired[str]
    systemPrompt: NotRequired[str]
    graderBinding: inputs.ModelProjectVersionedRef
    training: TrainingSettings
    learning: NotRequired[LearningSettings]


class ModelSetup(_ModelSetupFields):
    baseModel: inputs.ModelProjectBaseModel
    dataset: inputs.ModelProjectVersionedRef
    evaluation: Holdout


class DatasetVersion(TypedDict):
    id: str
    version: int


class HoldoutDataset(TypedDict):
    dataset: str | DatasetVersion
    split: NotRequired[Literal["validation", "frozen_eval"]]


class ModelSetupInput(_ModelSetupFields):
    baseModel: str | inputs.ModelProjectBaseModel
    dataset: str | DatasetVersion | inputs.ModelProjectVersionedRef
    evaluation: Holdout | HoldoutDataset


class SetupPreview(TypedDict):
    check: models.ModelProjectConfigurationCheck
    effectiveTraining: models.ModelProjectTrainingSetup
    effectiveHash: NotRequired[str]


class ReviewedModelSetup(TypedDict):
    schemaVersion: Literal["openpond.reviewedModelSetup.v1"]
    origin: str
    teamId: str
    request: inputs.ModelProjectSaveRequest
    preview: SetupPreview


class ModelSetupReceipt(TypedDict):
    project: models.HostedModelProjectSummary
    policy: models.ModelProjectVersionedRef | None
    operationId: str
    configurationHash: str


_CHECK = "/v1/model-projects/configuration/check?preview=true"
_RESOLVE = "/v1/model-projects/configuration/resolve"
_SAVE = "/v1/model-projects/configuration/save?receipt=true&effectiveHash="
_LIMITS = {"media": "application/json", "request_limit": 2 * 1024**2}
_CONTINUATION = {"shared": "shared", "stacked": "residual_append", "merged": "sequential_merge"}
_SFT_FIELDS = {"lora": {"rank", "alpha", "dropout", "targetModules"},
               "optimizer": {"learningRate", "epochs", "maxSteps", "batchSize", "gradientAccumulationSteps", "seed"},
               "dataset": {"completionOnly", "maxSequenceLength", "maxExamples", "selectionStrategy", "selectionSeed", "validationTaskIds"},
               "resourceLimits": {"cpuThreads", "memoryBytes", "wallTimeMs"}, "evaluation": {"maxOutputTokens"}}
_GRPO_FIELDS = {"lora": {"rank"}, "rollout": {"groupSize", "concurrency", "maxTurns", "maxOutputTokens", "temperature", "topP", "seed"},
                "optimizer": {"learningRate", "maxSteps", "clipRange", "iterations", "microbatchSize", "gradientAccumulationSteps", "advantageEpsilon", "adamw"},
                "dataset": {"maxPromptTokens", "maxExamples", "selectionStrategy"},
                "resourceLimits": {"wallTimeMs", "maxRollouts", "maxPayloadBytes"}, "loss": {"method", "klBeta"}}


def _sha(request: dict[str, Any]) -> str:
    return canonical_sha256({key: request[key] for key in ("project", "expectedRevision", "learning") if key in request})


def compile_model_setup(setup: ModelSetup, team_id: str) -> inputs.ModelProjectSaveRequest:
    try:
        training, base, evaluation = setup["training"], setup["baseModel"], setup["evaluation"]
        method = training["method"]
        if (set(setup) - (ModelSetup.__required_keys__ | ModelSetup.__optional_keys__) or
            not re.fullmatch(r"[A-Za-z0-9_-]{3,191}", team_id) or
            method not in ("grpo", "sft") or training["adapter"] != "lora" or
            evaluation["split"] not in ("validation", "frozen_eval") or
            base["source"] != "managed" or not all(base.get(key) for key in ("revision", "tokenizerRevision", "chatTemplateHash")) or
            set(training) - {"method", "adapter", "overrides", "recipe", "continuation"} or
            ("continuation" in training and method != "grpo")):
            raise ValueError
        version = "openpond.sftRecipe.v1" if method == "sft" else "openpond.rftRecipe.v1"
        recipe = training.get("recipe")
        if recipe is not None:
            expected_base = {**{key: base[key] for key in ("revision", "tokenizerRevision", "chatTemplateHash")}, "id": base["modelId"]}
            if ("overrides" in training or recipe.get("method") != method or
                recipe.get("schemaVersion") != version or recipe.get("parameterization") != "lora" or
                recipe.get("baseModel") != expected_base or cast(JsonObject, recipe["dataset"]).get("validationSplit") != evaluation["split"]):
                raise ValueError
        else:
            overrides = training.get("overrides", {})
            fields = _SFT_FIELDS if method == "sft" else _GRPO_FIELDS
            if any(key not in fields or not isinstance(group, dict) or set(group) - fields[key] for key, group in overrides.items()):
                raise ValueError
            recipe = {
                "schemaVersion": version, "method": method, "parameterization": "lora", **overrides,
                "dataset": {**cast(JsonObject, overrides.get("dataset", {})), "validationSplit": evaluation["split"]},
            }
        project: dict[str, Any] = {
            "id": setup["id"], "name": setup["name"], "profileId": team_id, "objective": setup.get("objective"),
            "defaultBaseModel": base, "defaultDestinationId": None,
            "trainingSetup": {
                "baseModel": base, "method": method, "tasksetRef": setup["dataset"], "evaluationTasksetRef": evaluation["release"],
                "rewardBindingRef": setup["graderBinding"], "recipe": recipe,
            },
        }
        if "systemPrompt" in setup:
            project["trainingSetup"]["systemPrompt"] = setup["systemPrompt"]
        if "continuation" in training:
            project["trainingSetup"]["continuationAdapterMode"] = _CONTINUATION[training["continuation"]]
        request: dict[str, Any] = {"schemaVersion": "openpond.modelProjectSave.v1", "operationId": "pending", "expectedRevision": 0, "project": project}
        if "learning" in setup:
            learning = setup["learning"]
            nightly = learning["schedule"] == "nightly"
            if ((not nightly and (learning["schedule"] != "approved_count" or "localTime" in learning or "timeZone" in learning)) or
                learning["maxSpendPerDayUsd"] < learning["maxSpendPerUpdateUsd"]):
                raise ValueError
            request["learning"] = {
                "mode": learning["schedule"], "localTime": learning["localTime"] if nightly else "00:00",
                "timeZone": learning["timeZone"] if nightly else "UTC", "minimumTasks": learning["minApprovedExamples"],
                "maximumSpendUsd": learning["maxSpendPerUpdateUsd"], "maximumDailySpendUsd": learning["maxSpendPerDayUsd"],
            }
        request = validate("ModelProjectSaveRequestSchema", request, request=True)
        request["operationId"] = "model-save:" + _sha(request)
        return cast(inputs.ModelProjectSaveRequest, request)
    except (KeyError, TypeError, ValueError, AttributeError):
        raise ProtocolError("invalid_model_setup") from None


def _setup_selections(setup: ModelSetup | ModelSetupInput) -> dict[str, Any]:
    try:
        base, dataset, evaluation = setup["baseModel"], setup["dataset"], setup["evaluation"]
        selections: dict[str, Any] = {}
        if isinstance(base, str):
            selections["baseModel"] = base.strip()
        if isinstance(dataset, str) or "version" in dataset:
            selections["dataset"] = dataset
        if "dataset" in evaluation:
            if set(evaluation) - {"dataset", "split"}:
                raise ValueError
            selections["evaluationDataset"] = evaluation["dataset"]
        return selections
    except (KeyError, TypeError, ValueError):
        raise ProtocolError("invalid_model_setup") from None


def _compile_resolved_setup(
    setup: ModelSetup | ModelSetupInput, team_id: str,
    selections: dict[str, Any], resolved: Any,
) -> inputs.ModelProjectSaveRequest:
    if not selections:
        return compile_model_setup(cast(ModelSetup, setup), team_id)
    try:
        if resolved["teamId"] != team_id:
            raise ValueError
        pinned = dict(setup)
        if "baseModel" in selections:
            base = resolved["baseModel"]
            if base["modelId"] != selections["baseModel"]:
                raise ValueError
            pinned["baseModel"] = base
        if "dataset" in selections:
            pinned["dataset"] = resolved["dataset"]
        if "evaluationDataset" in selections:
            pinned["evaluation"] = {
                "release": resolved["evaluationDataset"],
                "split": setup["evaluation"].get("split", "frozen_eval"),
            }
    except (KeyError, TypeError, ValueError):
        raise ProtocolError("model_setup_resolution_mismatch") from None
    return compile_model_setup(cast(ModelSetup, pinned), team_id)


def _origin(base_url: str) -> str:
    url = urlsplit(base_url)
    if url.path not in ("", "/"):
        raise ProtocolError("invalid_model_setup_origin")
    port = url.port
    authority = url.hostname
    if authority is None:
        raise ProtocolError("invalid_model_setup_origin")
    if ":" in authority:
        authority = f"[{authority}]"
    if port is not None and (url.scheme, port) not in (("http", 80), ("https", 443)):
        authority += f":{port}"
    return f"{url.scheme}://{authority}"


def _preview(value: Any, request: Any, team_id: str, origin: str) -> ReviewedModelSetup:
    try:
        check = validate("ModelProjectConfigurationCheckSchema", value["check"])
        effective = validate("ModelProjectTrainingSetupSchema", value["effectiveTraining"])
        if (check["projectId"] != request["project"]["id"] or
            check["expectedRevision"] != request["expectedRevision"] or check["configurationHash"] != _sha(request) or
            (check["canSave"] and value.get("effectiveHash") != canonical_sha256(effective))):
            raise ProtocolError("model_preview_mismatch")
        preview = {"check": check, "effectiveTraining": effective}
        if check["canSave"]:
            preview["effectiveHash"] = value["effectiveHash"]
        return cast(ReviewedModelSetup, {"schemaVersion": "openpond.reviewedModelSetup.v1", "origin": origin,
                                       "teamId": team_id, "request": request, "preview": preview})
    except (KeyError, TypeError, AttributeError):
        raise ProtocolError("model_preview_mismatch") from None


def _apply(value: ReviewedModelSetup, origin: str) -> ReviewedModelSetup:
    try:
        team_id = value["teamId"]
        request = validate("ModelProjectSaveRequestSchema", value["request"], request=True)
        if (value["origin"] != origin or value["schemaVersion"] != "openpond.reviewedModelSetup.v1" or
            not re.fullmatch(r"[A-Za-z0-9_-]{3,191}", team_id) or request["project"]["profileId"] != team_id or
            request["expectedRevision"] != 0 or request["operationId"] != "model-save:" + _sha(request)):
            raise ProtocolError("model_preview_scope_mismatch")
        result = _preview(value["preview"], request, team_id, origin)
        check = result["preview"]["check"]
        if not check["canSave"]:
            failure = next((finding["code"] for finding in check["findings"] if finding["severity"] == "error"), "model_preview_rejected")
            raise PonderError(failure, status=422)
        return result
    except (KeyError, TypeError):
        raise ProtocolError("model_preview_mismatch") from None


def _receipt(value: Any, reviewed: ReviewedModelSetup) -> ModelSetupReceipt:
    try:
        project = validate("HostedModelProjectSummarySchema", value["project"])
        policy = None if value["policy"] is None else validate("ModelProjectVersionedRefSchema", value["policy"])
        request = reviewed["request"]
        if (project["teamId"] != reviewed["teamId"] or project["portableProjectId"] != request["project"]["id"] or
            value["operationId"] != request["operationId"] or value["configurationHash"] != reviewed["preview"]["check"]["configurationHash"] or
            bool(policy) != ("learning" in request) or canonical_sha256(project["trainingSetup"]) != reviewed["preview"]["effectiveHash"]):
            raise ProtocolError("model_receipt_mismatch")
        return {"project": project, "policy": policy, "operationId": value["operationId"], "configurationHash": value["configurationHash"]}
    except (KeyError, TypeError, ProtocolError):
        raise ProtocolError("model_receipt_mismatch", outcome_unknown=True) from None


class HostedTraining(Training):
    def preview_model(self, setup: ModelSetup | ModelSetupInput) -> ReviewedModelSetup:
        origin = _origin(self._transport.base_url)
        team_id = self._transport.resolve_team()
        selections = _setup_selections(setup)
        resolved = self._transport.request("POST", _RESOLVE, selections, **_LIMITS) if selections else None
        request = _compile_resolved_setup(setup, team_id, selections, resolved)
        return _preview(self._transport.request("POST", _CHECK, request, **_LIMITS), request, team_id, origin)

    def apply_model(self, reviewed: ReviewedModelSetup) -> ModelSetupReceipt:
        value = _apply(reviewed, _origin(self._transport.base_url))
        self._transport.resolve_team(value["teamId"])
        receipt = self._transport.request("POST", _SAVE + value["preview"]["effectiveHash"], value["request"], **_LIMITS)
        return _receipt(receipt, value)

    def create_model(self, setup: ModelSetup | ModelSetupInput) -> ModelSetupReceipt:
        return self.apply_model(self.preview_model(setup))


class AsyncHostedTraining(AsyncTraining):
    async def preview_model(self, setup: ModelSetup | ModelSetupInput) -> ReviewedModelSetup:
        origin = _origin(self._transport.base_url)
        team_id = await self._transport.resolve_team()
        selections = _setup_selections(setup)
        resolved = await self._transport.request("POST", _RESOLVE, selections, **_LIMITS) if selections else None
        request = _compile_resolved_setup(setup, team_id, selections, resolved)
        return _preview(await self._transport.request("POST", _CHECK, request, **_LIMITS), request, team_id, origin)

    async def apply_model(self, reviewed: ReviewedModelSetup) -> ModelSetupReceipt:
        value = _apply(reviewed, _origin(self._transport.base_url))
        await self._transport.resolve_team(value["teamId"])
        receipt = await self._transport.request("POST", _SAVE + value["preview"]["effectiveHash"], value["request"], **_LIMITS)
        return _receipt(receipt, value)

    async def create_model(self, setup: ModelSetup | ModelSetupInput) -> ModelSetupReceipt:
        return await self.apply_model(await self.preview_model(setup))
