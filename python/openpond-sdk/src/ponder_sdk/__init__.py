"""Ponder Python SDK. Training execution remains capability-gated by the host."""
from importlib.metadata import version as _distribution_version

from .client import Client,AsyncClient
from .errors import PonderError,ProtocolError
from .wire import canonical_json,canonical_sha256
from . import models,inputs
from .decision_execution_identity import (
    DecisionOperationExpectation, DecisionScoreAdmissionExpectation,
    parse_decision_form_training, parse_decision_form_scoring,
    verify_decision_execution_capability, verify_decision_execution_capability_request,
)
from .decision_version_identity import (
    decision_source_preference, verify_decision_model_version, verify_saved_decision_experiment_source,
    experiment_starting_model_from_decision_version, decision_form_from_model_version,
    verify_decision_result_save,
)
from .decision_serving_identity import (
    parse_decision_model_score_request, resolved_decision_selection, verify_resolved_decision_selection,
    verify_decision_model_score_receipt, verify_decision_model_serving, verify_decision_serving_control,
)
__version__ = _distribution_version("ponder-sdk")
__all__ = [
    'Client', 'AsyncClient', 'PonderError', 'ProtocolError', 'canonical_json', 'canonical_sha256', 'models', 'inputs',
    'DecisionOperationExpectation', 'DecisionScoreAdmissionExpectation',
    'parse_decision_form_training', 'parse_decision_form_scoring',
    'verify_decision_execution_capability', 'verify_decision_execution_capability_request',
    'decision_source_preference', 'verify_decision_model_version', 'verify_saved_decision_experiment_source',
    'experiment_starting_model_from_decision_version', 'decision_form_from_model_version', 'verify_decision_result_save',
    'parse_decision_model_score_request', 'resolved_decision_selection', 'verify_resolved_decision_selection',
    'verify_decision_model_score_receipt', 'verify_decision_model_serving', 'verify_decision_serving_control',
]

from .task_submission import TaskInput
from .product_models import ModelBinding, ModelResult, ModelEvent, ModelUsage, ProductModel, AsyncProductModel

__all__ += ["TaskInput", "ModelBinding", "ModelResult", "ModelEvent", "ModelUsage", "ProductModel", "AsyncProductModel"]

from .model_setup import ModelSetup, ModelSetupInput, ReviewedModelSetup, ModelSetupReceipt
from .model_graders import CheckedGrader, JudgeCheckError, JudgeExample
from .model_attempts import AttemptReceipt, AttemptFeedback, AttemptFeedbackReceipt, ExternalModelAttempt
