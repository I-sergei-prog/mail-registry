from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import get_db
from file_validate import file_row_to_dict, merge_patch_file, validate_file_record
from filter_eval import file_matches_rules, parse_rules_json
from models import FileRecord, Letter, Project, SavedFilter
from schemas import FileRecordCreate, FileRecordRead, FileRecordUpdate
from settings_store import get_ui_config

router = APIRouter(prefix="/api/files", tags=["files"])


def _next_file_registry_number(db: Session, project_id: int, direction: str) -> str:
    prefix = "ВФ" if direction == "incoming" else "ИФ"
    year = datetime.now().year
    pattern = f"{prefix}-{year}-%"
    rows = db.scalars(
        select(FileRecord.registry_number).where(
            FileRecord.project_id == project_id,
            FileRecord.registry_number.like(pattern),
        )
    ).all()
    max_seq = 0
    for r in rows:
        parts = r.split("-")
        if len(parts) == 3 and parts[1].isdigit() and int(parts[1]) == year:
            try:
                max_seq = max(max_seq, int(parts[2]))
            except ValueError:
                continue
    return f"{prefix}-{year}-{max_seq + 1:04d}"


@router.get("", response_model=list[FileRecordRead])
def list_files(
    project_id: int = Query(1, ge=1),
    direction: str | None = None,
    saved_filter_id: int | None = None,
    rules_json: str | None = None,
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    q = select(FileRecord).where(FileRecord.project_id == project_id).order_by(
        FileRecord.registered_at.desc(), FileRecord.id.desc()
    )
    if direction in ("incoming", "outgoing"):
        q = q.where(FileRecord.direction == direction)
    rows = list(db.scalars(q).all())
    if saved_filter_id is not None:
        sf = db.get(SavedFilter, saved_filter_id)
        if not sf or sf.project_id != project_id or sf.entity != "files":
            raise HTTPException(status_code=404, detail="Фильтр не найден")
        rules = parse_rules_json(sf.rules_json)
        rows = [r for r in rows if file_matches_rules(r, rules)]
    if rules_json is not None and str(rules_json).strip():
        rules2 = parse_rules_json(str(rules_json))
        if rules2:
            rows = [r for r in rows if file_matches_rules(r, rules2)]
    return rows


@router.get("/{file_id}", response_model=FileRecordRead)
def get_file(
    file_id: int,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(FileRecord, file_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    return row


@router.post("", response_model=FileRecordRead)
def create_file(
    body: FileRecordCreate,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    cfg = get_ui_config(db, project_id)
    data = body.model_dump()
    if data.get("registered_at") is None:
        data["registered_at"] = datetime.now(timezone.utc).replace(tzinfo=None)
    try:
        v = validate_file_record(cfg, data, preserve_from=None)
    except HTTPException:
        raise
    if v.get("letter_id") is not None:
        lt = db.get(Letter, v["letter_id"])
        if not lt or lt.project_id != project_id:
            raise HTTPException(status_code=400, detail="Письмо с таким ID не найдено в проекте")
    reg = _next_file_registry_number(db, project_id, v["direction"])
    row = FileRecord(
        project_id=project_id,
        direction=v["direction"],
        registry_number=reg,
        registered_at=v["registered_at"],
        title=v["title"],
        file_names=v["file_names"] or "",
        counterparty=v["counterparty"],
        notes=v.get("notes"),
        storage_ref=v.get("storage_ref"),
        letter_id=v.get("letter_id"),
        custom_fields=v.get("custom_fields") or {},
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@router.patch("/{file_id}", response_model=FileRecordRead)
def update_file(
    file_id: int,
    body: FileRecordUpdate,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(FileRecord, file_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    patch = body.model_dump(exclude_unset=True)
    if "letter_id" in patch and patch["letter_id"] is not None:
        linked = db.get(Letter, patch["letter_id"])
        if not linked or linked.project_id != project_id:
            raise HTTPException(status_code=400, detail="Письмо с таким ID не найдено в проекте")
    cfg = get_ui_config(db, project_id)
    base = file_row_to_dict(row)
    merged = merge_patch_file(base, patch)
    try:
        v = validate_file_record(cfg, merged, preserve_from=base)
    except HTTPException:
        raise
    row.registered_at = v["registered_at"]
    row.title = v["title"]
    row.file_names = v["file_names"] or ""
    row.counterparty = v["counterparty"]
    row.notes = v.get("notes")
    row.storage_ref = v.get("storage_ref")
    row.letter_id = v.get("letter_id")
    row.custom_fields = v.get("custom_fields") or {}
    db.commit()
    db.refresh(row)
    return row


@router.delete("/{file_id}")
def delete_file(
    file_id: int,
    project_id: int = Query(1, ge=1),
    db: Session = Depends(get_db),
):
    if db.get(Project, project_id) is None:
        raise HTTPException(status_code=404, detail="Проект не найден")
    row = db.get(FileRecord, file_id)
    if not row or row.project_id != project_id:
        raise HTTPException(status_code=404, detail="Запись не найдена")
    db.delete(row)
    db.commit()
    return {"ok": True}
