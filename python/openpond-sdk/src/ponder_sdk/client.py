"""Native clients share one explicitly owned HTTP connection pool."""
from __future__ import annotations
from .transport import Transport,AsyncTransport
from .errors import PonderError, ProtocolError
from . import models
from .task_submission import TaskInput, DatasetBinding, AsyncDatasetBinding
from .product_models import ModelBinding
from .model_attempts import Attempts, AsyncAttempts, CapturingModel, AsyncCapturingModel
from .model_setup import HostedTraining, AsyncHostedTraining
from .model_graders import Graders, AsyncGraders
from .models_client import Models,AsyncModels
from .learning import Learning,AsyncLearning
from .post_training import PostTraining,AsyncPostTraining
from .evaluation_runs import EvaluationRuns,AsyncEvaluationRuns
from .datasets import Datasets,AsyncDatasets
from .dataset_imports import DatasetImports,AsyncDatasetImports
from .tool_learning import ToolLearning,AsyncToolLearning
from .dataset_preparations import DatasetPreparations,AsyncDatasetPreparations
from .dataset_creation import DATASET_CREATE_PATH, created_dataset

DEFAULT_API_BASE_URL = "https://api.openpond.ai"

class Client:
    def __init__(self,*,base_url:str=DEFAULT_API_BASE_URL,api_key:str,team_id:str|None=None,project_id:str|None=None,timeout:float=30,read_attempts:int=3,dataset_id:str|None=None,serving_base_url:str|None=None,serving_api_key:str|None=None,model_aliases:dict[str,str|ModelBinding]|None=None):
        self.team_id=team_id
        self.dataset_id=dataset_id
        self._transport=Transport(base_url,api_key,team_id,project_id=project_id,timeout=timeout,read_attempts=read_attempts)
        self.training=HostedTraining(self._transport,team_id)
        self.create_model=self.training.create_model
        self.graders=Graders(self._transport)
        attempts = Attempts(self._transport)
        self.feedback = attempts.feedback
        self.inspect_attempt = attempts.inspect
        self.models=Models(self._transport,team_id)
        self._serving_base_url = serving_base_url if serving_base_url is not None else base_url.rstrip("/") + "/v1"
        self._serving_api_key = serving_api_key or api_key
        self._scope_serving = serving_base_url is None and serving_api_key is None
        self.models.configure_aliases(model_aliases or {}, self._serving_base_url, self._serving_api_key)
        self.learning=Learning(self._transport,team_id)
        self.post_training=PostTraining(self._transport,team_id)
        self.evaluation_runs=EvaluationRuns(self._transport,team_id)
        self.datasets=Datasets(self._transport,team_id)
        self.dataset_imports=DatasetImports(self._transport)
        self.dataset_preparations=DatasetPreparations(self._transport,team_id)
    def model(self, binding: str | ModelBinding) -> CapturingModel:
        return CapturingModel(self._transport, binding, self._serving_base_url, self._serving_api_key, scope_serving=self._scope_serving)

    def dataset(self, dataset_id: str) -> DatasetBinding:
        return DatasetBinding(self.datasets, dataset_id)
    def create_dataset(self, *, id: str, name: str) -> models.DatasetWorkspaceReceipt:
        team_id = self._transport.resolve_team()
        id, name = id.strip(), name.strip()
        receipt = self._transport.request("POST", DATASET_CREATE_PATH, {"id": id, "name": name},
                                          media="application/json", request_limit=8192, response_limit=131072)
        return created_dataset(receipt, team_id=team_id, dataset_id=id, name=name)
    def add_task(self, task_or_dataset: TaskInput | str, task: TaskInput | None = None, *, idempotency_key: str | None = None) -> models.DatasetTaskAppendReceipt:
        """Awaiting is unnecessary in sync code: this blocks until durable receipt."""
        destination = task_or_dataset if isinstance(task_or_dataset,str) else self.dataset_id
        content = task if isinstance(task_or_dataset,str) else task_or_dataset
        if not destination or content is None:
            raise ProtocolError('dataset_binding_required')
        return self.dataset(destination).add_task(content,idempotency_key=idempotency_key)
    def tool_learning(self, *, project_id: str) -> ToolLearning:
        """Bind tool learning to one project without creating another HTTP pool."""
        return ToolLearning(self._transport, self.team_id, project_id)
    def close(self)->None:self._transport.close()
    def __enter__(self)->Client:return self
    def __exit__(self,*exception)->None:
        try:self.close()
        except PonderError:
            if exception[0] is None:raise

class AsyncClient:
    def __init__(self,*,base_url:str=DEFAULT_API_BASE_URL,api_key:str,team_id:str|None=None,project_id:str|None=None,timeout:float=30,read_attempts:int=3,dataset_id:str|None=None,serving_base_url:str|None=None,serving_api_key:str|None=None,model_aliases:dict[str,str|ModelBinding]|None=None):
        self.team_id=team_id
        self.dataset_id=dataset_id
        self._transport=AsyncTransport(base_url,api_key,team_id,project_id=project_id,timeout=timeout,read_attempts=read_attempts)
        self.training=AsyncHostedTraining(self._transport,team_id)
        self.create_model=self.training.create_model
        self.graders=AsyncGraders(self._transport)
        attempts = AsyncAttempts(self._transport)
        self.feedback = attempts.feedback
        self.inspect_attempt = attempts.inspect
        self.models=AsyncModels(self._transport,team_id)
        self._serving_base_url = serving_base_url if serving_base_url is not None else base_url.rstrip("/") + "/v1"
        self._serving_api_key = serving_api_key or api_key
        self._scope_serving = serving_base_url is None and serving_api_key is None
        self.models.configure_aliases(model_aliases or {}, self._serving_base_url, self._serving_api_key)
        self.learning=AsyncLearning(self._transport,team_id)
        self.post_training=AsyncPostTraining(self._transport,team_id)
        self.evaluation_runs=AsyncEvaluationRuns(self._transport,team_id)
        self.datasets=AsyncDatasets(self._transport,team_id)
        self.dataset_imports=AsyncDatasetImports(self._transport)
        self.dataset_preparations=AsyncDatasetPreparations(self._transport,team_id)
    def model(self, binding: str | ModelBinding) -> AsyncCapturingModel:
        return AsyncCapturingModel(self._transport, binding, self._serving_base_url, self._serving_api_key, scope_serving=self._scope_serving)

    def dataset(self, dataset_id: str) -> AsyncDatasetBinding:
        return AsyncDatasetBinding(self.datasets, dataset_id)
    async def create_dataset(self, *, id: str, name: str) -> models.DatasetWorkspaceReceipt:
        team_id = await self._transport.resolve_team()
        id, name = id.strip(), name.strip()
        receipt = await self._transport.request("POST", DATASET_CREATE_PATH, {"id": id, "name": name},
                                                media="application/json", request_limit=8192, response_limit=131072)
        return created_dataset(receipt, team_id=team_id, dataset_id=id, name=name)
    async def add_task(self, task_or_dataset: TaskInput | str, task: TaskInput | None = None, *, idempotency_key: str | None = None) -> models.DatasetTaskAppendReceipt:
        """Await the durable receipt using the existing async HTTP pool."""
        destination = task_or_dataset if isinstance(task_or_dataset,str) else self.dataset_id
        content = task if isinstance(task_or_dataset,str) else task_or_dataset
        if not destination or content is None:
            raise ProtocolError('dataset_binding_required')
        return await self.dataset(destination).add_task(content,idempotency_key=idempotency_key)
    def tool_learning(self, *, project_id: str) -> AsyncToolLearning:
        """Bind tool learning to one project using this client's async pool."""
        return AsyncToolLearning(self._transport, self.team_id, project_id)
    async def close(self)->None:await self._transport.close()
    async def __aenter__(self)->AsyncClient:return self
    async def __aexit__(self,*exception)->None:
        try:await self.close()
        except PonderError:
            if exception[0] is None:raise
