from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

MAX_SOURCES = 12


class NotebookCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)

    @field_validator('title', mode='before')
    @classmethod
    def trim_title(cls, value):
        return value.replace("\0", "").strip() if isinstance(value, str) else value


class NotebookPatch(NotebookCreate):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    status: Literal['active', 'archived'] | None = None
    selected_source_ids: list[UUID] | None = Field(default=None, max_length=MAX_SOURCES)

    @model_validator(mode='after')
    def validate_patch(self):
        if any(getattr(self, name) is None for name in self.model_fields_set):
            raise ValueError('Patch fields cannot be null')
        if self.selected_source_ids is not None:
            self.selected_source_ids = list(dict.fromkeys(self.selected_source_ids))
        return self


class NotebookSearch(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    mode: Literal['quick', 'deep']

    @field_validator('query', mode='before')
    @classmethod
    def trim_query(cls, value):
        return value.replace("\0", "").strip() if isinstance(value, str) else value


class NotebookSourceItem(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    title: str | None = Field(default=None, max_length=300)


class NotebookImport(BaseModel):
    items: list[NotebookSourceItem] = Field(min_length=1, max_length=MAX_SOURCES)


class PublicNotebookSuggestions(BaseModel):
    items: list[NotebookSourceItem] = Field(min_length=1, max_length=24)


class PublicNotebookModeration(BaseModel):
    action: Literal['approve', 'reject']


class _NotebookQuestion(BaseModel):
    query: str = Field(min_length=1, max_length=4000)
    request_id: str = Field(min_length=1, max_length=128, pattern=r'^[A-Za-z0-9_.:-]+$')

    @field_validator('query', mode='before')
    @classmethod
    def trim_query(cls, value):
        return value.replace("\0", "").strip() if isinstance(value, str) else value


class PublicNotebookQuestion(_NotebookQuestion):
    source_ids: list[UUID] = Field(default_factory=list, max_length=MAX_SOURCES)
    web_search: bool = False

    @field_validator('source_ids')
    @classmethod
    def validate_source_ids(cls, value):
        if len(set(value)) != len(value):
            raise ValueError("source_ids must contain unique UUIDs")
        return sorted(value)

    @model_validator(mode='after')
    def validate_scope(self):
        if not self.web_search and 'source_ids' in self.model_fields_set and not self.source_ids:
            raise ValueError("source_ids must not be empty when web_search is disabled")
        return self


class NotebookQuestion(_NotebookQuestion):
    source_ids: list[UUID] = Field(min_length=1, max_length=MAX_SOURCES)

    @field_validator('source_ids')
    @classmethod
    def canonical_ids(cls, value):
        return sorted(set(value))


class NotebookSaveNote(BaseModel):
    message_id: UUID


class PublicNotebookNoteCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=8000)
    session_id: UUID | None = None

    @field_validator('title', 'content', mode='before')
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class PublicNotebookNoteUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    content: str | None = Field(default=None, min_length=1, max_length=8000)

    @field_validator('title', 'content', mode='before')
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value


class PublicNotebookArtifactCreate(BaseModel):
    turn_id: UUID
    format: Literal['brief', 'outline', 'cards', 'quiz', 'slides', 'report', 'map', 'infographic']
    title: str = Field(min_length=1, max_length=300)
    content: dict
    session_id: UUID | None = None

    @field_validator('title', mode='before')
    @classmethod
    def trim_title(cls, value):
        return value.strip() if isinstance(value, str) else value


class PublicNotebookArtifactGenerate(BaseModel):
    turn_id: UUID
    format: Literal['brief', 'outline', 'cards', 'quiz', 'slides', 'report', 'map', 'infographic', 'guide']
    session_id: UUID | None = None
    force: bool = False
