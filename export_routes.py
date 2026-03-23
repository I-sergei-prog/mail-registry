import json
from datetime import datetime
from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import get_db
from models import FileRecord, Letter, Project

router = APIRouter(tags=["export"])


def _letters_filename(project_slug: str) -> str:
    d = datetime.now().strftime("%Y-%m-%d")
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in project_slug)[:40]
    return f"letters_{safe}_{d}.xlsx"


def _files_filename(project_slug: str) -> str:
    d = datetime.now().strftime("%Y-%m-%d")
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in project_slug)[:40]
    return f"files_{safe}_{d}.xlsx"


@router.get("/api/export/letters")
def export_letters_xlsx(
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    try:
        from openpyxl import Workbook
    except ImportError as e:
        raise HTTPException(status_code=500, detail="Модуль openpyxl не установлен") from e

    proj = db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Проект не найден")
    rows = db.scalars(
        select(Letter)
        .where(Letter.project_id == project_id)
        .order_by(Letter.registered_at.desc(), Letter.id.desc())
    ).all()

    wb = Workbook()
    ws = wb.active
    ws.title = "Письма"
    headers = [
        "id",
        "project_id",
        "direction",
        "registry_number",
        "registered_at",
        "document_date",
        "counterparty",
        "subject",
        "external_ref",
        "channel",
        "status",
        "notes",
        "linked_letter_id",
        "custom_fields_json",
    ]
    ws.append(headers)
    for r in rows:
        cf = r.custom_fields or {}
        ws.append(
            [
                r.id,
                r.project_id,
                r.direction,
                r.registry_number,
                r.registered_at.isoformat() if r.registered_at else "",
                r.document_date.isoformat() if r.document_date else "",
                r.counterparty,
                r.subject,
                r.external_ref or "",
                r.channel,
                r.status,
                r.notes or "",
                r.linked_letter_id or "",
                json.dumps(cf, ensure_ascii=False),
            ]
        )

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_letters_filename(proj.slug)}"'},
    )


@router.get("/api/export/files")
def export_files_xlsx(
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    try:
        from openpyxl import Workbook
    except ImportError as e:
        raise HTTPException(status_code=500, detail="Модуль openpyxl не установлен") from e

    proj = db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Проект не найден")
    rows = db.scalars(
        select(FileRecord)
        .where(FileRecord.project_id == project_id)
        .order_by(FileRecord.registered_at.desc(), FileRecord.id.desc())
    ).all()

    wb = Workbook()
    ws = wb.active
    ws.title = "Файлы"
    headers = [
        "id",
        "project_id",
        "direction",
        "registry_number",
        "registered_at",
        "title",
        "file_names",
        "counterparty",
        "notes",
        "storage_ref",
        "letter_id",
        "custom_fields",
    ]
    ws.append(headers)
    for r in rows:
        ws.append(
            [
                r.id,
                r.project_id,
                r.direction,
                r.registry_number,
                r.registered_at.isoformat() if r.registered_at else "",
                r.title,
                r.file_names,
                r.counterparty,
                r.notes or "",
                r.storage_ref or "",
                r.letter_id or "",
                json.dumps(r.custom_fields or {}, ensure_ascii=False),
            ]
        )

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{_files_filename(proj.slug)}"'},
    )
