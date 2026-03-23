from datetime import date, datetime
from typing import Any

from sqlalchemy import Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from database import Base


class AppSetting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    slug: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    ui_config: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now(), nullable=False)

    letters: Mapped[list["Letter"]] = relationship("Letter", back_populates="project")
    file_records: Mapped[list["FileRecord"]] = relationship("FileRecord", back_populates="project")


class Letter(Base):
    __tablename__ = "letters"
    __table_args__ = (UniqueConstraint("project_id", "registry_number", name="uq_letter_project_reg"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    registry_number: Mapped[str] = mapped_column(String(64), nullable=False)
    registered_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    counterparty: Mapped[str] = mapped_column(String(512), nullable=False)
    subject: Mapped[str] = mapped_column(String(1024), nullable=False)
    external_ref: Mapped[str | None] = mapped_column(String(256), nullable=True)
    channel: Mapped[str] = mapped_column(String(64), nullable=False, default="email")
    status: Mapped[str] = mapped_column(String(64), nullable=False, default="registered")
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    linked_letter_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("letters.id", ondelete="SET NULL"), nullable=True
    )
    custom_fields: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    project: Mapped["Project"] = relationship("Project", back_populates="letters")
    linked_letter: Mapped["Letter | None"] = relationship(
        "Letter", remote_side=[id], foreign_keys=[linked_letter_id]
    )


class LetterRelation(Base):
    """Связь между двумя письмами одного проекта (ответ, пересылка, см. тип)."""

    __tablename__ = "letter_relations"
    __table_args__ = (UniqueConstraint("project_id", "from_letter_id", "to_letter_id", name="uq_letter_rel_pair"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    from_letter_id: Mapped[int] = mapped_column(Integer, ForeignKey("letters.id", ondelete="CASCADE"), nullable=False)
    to_letter_id: Mapped[int] = mapped_column(Integer, ForeignKey("letters.id", ondelete="CASCADE"), nullable=False)
    relation_type: Mapped[str] = mapped_column(String(64), nullable=False, default="related")
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class SavedFilter(Base):
    """Сохранённые наборы условий для реестров."""

    __tablename__ = "saved_filters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(String(256), nullable=False)
    entity: Mapped[str] = mapped_column(String(32), nullable=False)
    rules_json: Mapped[str] = mapped_column(Text, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class FileRecord(Base):
    __tablename__ = "file_records"
    __table_args__ = (UniqueConstraint("project_id", "registry_number", name="uq_file_project_reg"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[int] = mapped_column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    direction: Mapped[str] = mapped_column(String(16), nullable=False)
    registry_number: Mapped[str] = mapped_column(String(64), nullable=False)
    registered_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    title: Mapped[str] = mapped_column(String(512), nullable=False)
    file_names: Mapped[str] = mapped_column(Text, nullable=False, default="")
    counterparty: Mapped[str] = mapped_column(String(512), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    storage_ref: Mapped[str | None] = mapped_column(String(512), nullable=True)
    letter_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("letters.id", ondelete="SET NULL"), nullable=True
    )
    custom_fields: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    project: Mapped["Project"] = relationship("Project", back_populates="file_records")
    letter: Mapped["Letter | None"] = relationship("Letter", foreign_keys=[letter_id])
