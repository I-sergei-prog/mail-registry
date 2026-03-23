from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, Field


class LetterCreate(BaseModel):
    """Все поля опциональны на уровне API: фактические требования задаёт ui_config."""

    direction: str | None = None
    registered_at: datetime | None = None
    document_date: date | None = None
    counterparty: str | None = Field(None, max_length=512)
    subject: str | None = Field(None, max_length=1024)
    external_ref: str | None = Field(None, max_length=256)
    channel: str | None = Field(None, max_length=64)
    status: str | None = Field(None, max_length=64)
    notes: str | None = None
    linked_letter_id: int | None = None
    custom_fields: dict[str, Any] = Field(default_factory=dict)


class LetterUpdate(BaseModel):
    registered_at: datetime | None = None
    document_date: date | None = None
    counterparty: str | None = Field(None, max_length=512)
    subject: str | None = Field(None, max_length=1024)
    external_ref: str | None = Field(None, max_length=256)
    channel: str | None = Field(None, max_length=64)
    status: str | None = Field(None, max_length=64)
    notes: str | None = None
    linked_letter_id: int | None = None
    custom_fields: dict[str, Any] | None = None


class LetterRead(BaseModel):
    id: int
    project_id: int
    direction: str
    registry_number: str
    registered_at: datetime
    document_date: date | None
    counterparty: str
    subject: str
    external_ref: str | None
    channel: str
    status: str
    notes: str | None
    linked_letter_id: int | None
    custom_fields: dict[str, Any] = Field(default_factory=dict)

    class Config:
        from_attributes = True


class FileRecordCreate(BaseModel):
    """Все поля опциональны на уровне API: требования задаёт ui_config.file_fields."""

    direction: str | None = None
    registered_at: datetime | None = None
    title: str | None = Field(None, max_length=512)
    file_names: str | None = Field(None, max_length=8000)
    counterparty: str | None = Field(None, max_length=512)
    notes: str | None = None
    storage_ref: str | None = Field(None, max_length=512)
    letter_id: int | None = None
    custom_fields: dict[str, Any] = Field(default_factory=dict)


class FileRecordUpdate(BaseModel):
    registered_at: datetime | None = None
    title: str | None = Field(None, max_length=512)
    file_names: str | None = Field(None, max_length=8000)
    counterparty: str | None = Field(None, max_length=512)
    notes: str | None = None
    storage_ref: str | None = Field(None, max_length=512)
    letter_id: int | None = None
    custom_fields: dict[str, Any] | None = None


class FileRecordRead(BaseModel):
    id: int
    project_id: int
    direction: str
    registry_number: str
    registered_at: datetime
    title: str
    file_names: str
    counterparty: str
    notes: str | None
    storage_ref: str | None
    letter_id: int | None
    custom_fields: dict[str, Any] = Field(default_factory=dict)

    class Config:
        from_attributes = True
