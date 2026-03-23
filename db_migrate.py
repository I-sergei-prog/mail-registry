"""Пошаговые миграции SQLite (без Alembic)."""

import json
from datetime import datetime, timezone

from sqlalchemy import text

from config_defaults import default_ui_config
from database import engine


def _table_exists(conn, name: str) -> bool:
    r = conn.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' AND name=:n"),
        {"n": name},
    )
    return r.fetchone() is not None


def _column_names(conn, table: str) -> list[str]:
    return [row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))]


def _ensure_composite_unique(conn, table: str, col_a: str, col_b: str, index_name: str) -> None:
    conn.execute(text(f'CREATE UNIQUE INDEX IF NOT EXISTS "{index_name}" ON {table}({col_a}, {col_b})'))


def _rebuild_letters_table(conn) -> None:
    """Старый UNIQUE(registry_number) в SQLite часто оформлен как sqlite_autoindex — DROP INDEX невозможен."""
    conn.execute(text("DROP TABLE IF EXISTS letter_relations"))
    cols = _column_names(conn, "letters") if _table_exists(conn, "letters") else []
    has_proj = "project_id" in cols
    conn.execute(
        text(
            """
            CREATE TABLE letters_new (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                direction VARCHAR(16) NOT NULL,
                registry_number VARCHAR(64) NOT NULL,
                registered_at DATETIME NOT NULL,
                document_date DATE,
                counterparty VARCHAR(512) NOT NULL,
                subject VARCHAR(1024) NOT NULL,
                external_ref VARCHAR(256),
                channel VARCHAR(64) NOT NULL,
                status VARCHAR(64) NOT NULL,
                notes TEXT,
                linked_letter_id INTEGER,
                custom_fields TEXT,
                UNIQUE (project_id, registry_number),
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY (linked_letter_id) REFERENCES letters_new (id) ON DELETE SET NULL
            )
            """
        )
    )
    if _table_exists(conn, "letters") and cols:
        proj_sql = "project_id" if has_proj else "1"
        conn.execute(
            text(
                f"""
                INSERT INTO letters_new (
                    id, project_id, direction, registry_number, registered_at, document_date,
                    counterparty, subject, external_ref, channel, status, notes, linked_letter_id, custom_fields
                )
                SELECT
                    id, {proj_sql}, direction, registry_number, registered_at, document_date,
                    counterparty, subject, external_ref, channel, status, notes, linked_letter_id, custom_fields
                FROM letters
                """
            )
        )
        conn.execute(text("DROP TABLE letters"))
    conn.execute(text("ALTER TABLE letters_new RENAME TO letters"))


def _rebuild_file_records_table(conn) -> None:
    cols = _column_names(conn, "file_records") if _table_exists(conn, "file_records") else []
    has_proj = "project_id" in cols
    conn.execute(
        text(
            """
            CREATE TABLE file_records_new (
                id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                direction VARCHAR(16) NOT NULL,
                registry_number VARCHAR(64) NOT NULL,
                registered_at DATETIME NOT NULL,
                title VARCHAR(512) NOT NULL,
                file_names TEXT NOT NULL,
                counterparty VARCHAR(512) NOT NULL,
                notes TEXT,
                storage_ref VARCHAR(512),
                letter_id INTEGER,
                UNIQUE (project_id, registry_number),
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
                FOREIGN KEY (letter_id) REFERENCES letters(id) ON DELETE SET NULL
            )
            """
        )
    )
    if _table_exists(conn, "file_records") and cols:
        proj_sql = "project_id" if has_proj else "1"
        conn.execute(
            text(
                f"""
                INSERT INTO file_records_new (
                    id, project_id, direction, registry_number, registered_at, title, file_names,
                    counterparty, notes, storage_ref, letter_id
                )
                SELECT
                    id, {proj_sql}, direction, registry_number, registered_at, title, file_names,
                    counterparty, notes, storage_ref, letter_id
                FROM file_records
                """
            )
        )
        conn.execute(text("DROP TABLE file_records"))
    conn.execute(text("ALTER TABLE file_records_new RENAME TO file_records"))


def migrate_db() -> None:
    with engine.begin() as conn:
        if not _table_exists(conn, "projects"):
            conn.execute(
                text(
                    """
                    CREATE TABLE projects (
                        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                        name VARCHAR(256) NOT NULL,
                        slug VARCHAR(64) NOT NULL UNIQUE,
                        ui_config TEXT NOT NULL,
                        created_at DATETIME DEFAULT (CURRENT_TIMESTAMP) NOT NULL
                    )
                    """
                )
            )

        cnt = conn.execute(text("SELECT COUNT(*) FROM projects")).fetchone()[0]
        if cnt == 0:
            cfg_json = json.dumps(default_ui_config(), ensure_ascii=False)
            if _table_exists(conn, "settings"):
                cfg_row = conn.execute(
                    text("SELECT value FROM settings WHERE key = 'ui_config' LIMIT 1")
                ).fetchone()
                if cfg_row and cfg_row[0]:
                    try:
                        json.loads(cfg_row[0])
                        cfg_json = cfg_row[0]
                    except json.JSONDecodeError:
                        pass
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            conn.execute(
                text(
                    "INSERT INTO projects (id, name, slug, ui_config, created_at) VALUES "
                    "(:id, :name, :slug, :cfg, :ts)"
                ),
                {
                    "id": 1,
                    "name": "По умолчанию",
                    "slug": "default",
                    "cfg": cfg_json,
                    "ts": now,
                },
            )

        if _table_exists(conn, "letters"):
            cols = _column_names(conn, "letters")
            if "custom_fields" not in cols:
                conn.execute(text("ALTER TABLE letters ADD COLUMN custom_fields TEXT DEFAULT '{}'"))
                cols = _column_names(conn, "letters")
            if "project_id" not in cols:
                _rebuild_letters_table(conn)
            else:
                conn.execute(text("UPDATE letters SET project_id = 1 WHERE project_id IS NULL"))
                _ensure_composite_unique(conn, "letters", "project_id", "registry_number", "uq_letter_project_reg")

        if _table_exists(conn, "file_records"):
            cols = _column_names(conn, "file_records")
            if "project_id" not in cols:
                _rebuild_file_records_table(conn)
                cols = _column_names(conn, "file_records")
            if "custom_fields" not in cols:
                conn.execute(text("ALTER TABLE file_records ADD COLUMN custom_fields TEXT DEFAULT '{}'"))
            if "project_id" in cols:
                conn.execute(text("UPDATE file_records SET project_id = 1 WHERE project_id IS NULL"))
                _ensure_composite_unique(
                    conn, "file_records", "project_id", "registry_number", "uq_file_project_reg"
                )

        if not _table_exists(conn, "letter_relations"):
            conn.execute(
                text(
                    """
                    CREATE TABLE letter_relations (
                        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                        from_letter_id INTEGER NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
                        to_letter_id INTEGER NOT NULL REFERENCES letters(id) ON DELETE CASCADE,
                        relation_type VARCHAR(64) NOT NULL,
                        note TEXT,
                        CONSTRAINT uq_letter_rel_pair UNIQUE (project_id, from_letter_id, to_letter_id)
                    )
                    """
                )
            )

        if not _table_exists(conn, "saved_filters"):
            conn.execute(
                text(
                    """
                    CREATE TABLE saved_filters (
                        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                        project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                        name VARCHAR(256) NOT NULL,
                        entity VARCHAR(32) NOT NULL,
                        rules_json TEXT NOT NULL,
                        sort_order INTEGER NOT NULL DEFAULT 0
                    )
                    """
                )
            )
