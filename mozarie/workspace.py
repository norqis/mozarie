"""Small durable catalogue store.

The process cache deliberately remains disposable.  Only the review work that
cannot be reconstructed from the source images is written here.
"""

from __future__ import annotations

import io
import json
import base64
import os
import shutil
import sqlite3
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Iterator

from PIL import Image, UnidentifiedImageError
import numpy as np

from .image_io import open_image
from .core import ClientError, safe_import_relative_path
from .masks import compose_masks, expand_mask, mask_bounds, union_mask


def _chunks(db: sqlite3.Connection, values: list[str], *, reserved_binds: int = 0) -> Iterator[list[str]]:
    """Split one IN clause by this connection's actual bind-variable limit."""
    limit = db.getlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER)
    available = limit - reserved_binds
    if available < 1:
        raise sqlite3.OperationalError("SQLite bind-variable limit is too small")
    for index in range(0, len(values), available):
        yield values[index:index + available]


def native_source_identity(root: Path | str) -> str:
    """Use Windows' case-insensitive path identity in durable source rows."""
    return os.path.normcase(str(Path(root).resolve()))


class WorkspaceOpenError(RuntimeError):
    """The durable workspace cannot be safely opened as the current schema."""


class ProjectNameAlreadyExistsError(ValueError):
    """A project name conflicts with the database uniqueness constraint."""


class ProjectSourceUnavailableError(ValueError):
    """A requested project source is missing or is not native."""


class ProjectSourcePathConflictError(ValueError):
    """Another native source in this project already owns the path."""


class ProjectSourceNoMatchError(ValueError):
    """A replacement native source has no images from the stored source."""


class _ClosingConnection(sqlite3.Connection):
    """sqlite's context manager commits but does not close on Windows."""
    _retry_cancel: threading.Event | None = None

    def _retry_busy(self, action: Callable[[], Any]) -> Any:
        while True:
            try:
                return action()
            except sqlite3.OperationalError as exc:
                if "busy" not in str(exc).lower() and "locked" not in str(exc).lower():
                    raise
                if self._retry_cancel is not None and self._retry_cancel.wait(0.05):
                    raise
                if self._retry_cancel is None:
                    time.sleep(0.05)

    def execute(self, sql: str, parameters: Any = (), /) -> sqlite3.Cursor:
        return self._retry_busy(lambda: super(_ClosingConnection, self).execute(sql, parameters))

    def executemany(self, sql: str, parameters: Any, /) -> sqlite3.Cursor:
        return self._retry_busy(lambda: super(_ClosingConnection, self).executemany(sql, parameters))

    def executescript(self, sql_script: str, /) -> sqlite3.Cursor:
        return self._retry_busy(lambda: super(_ClosingConnection, self).executescript(sql_script))

    def __exit__(self, *args: Any) -> None:
        try:
            super().__exit__(*args)
        finally:
            self.close()


class _PendingWorkspaceCommit:
    """One already-prepared SQLite transaction, finished by the state publisher."""
    def __init__(self, db: sqlite3.Connection) -> None:
        self._db = db

    def commit(self) -> None:
        try:
            self._db.execute("COMMIT")
        finally:
            self._db.close()

    def rollback(self) -> None:
        try:
            self._db.execute("ROLLBACK")
        finally:
            self._db.close()


class WorkspaceStore:
    # This is one current project-store schema.  Existing data is either this
    # schema or it must be explicitly recreated; migrations are intentionally
    # not supported.
    VERSION = 11

    def __init__(self, data_dir: Path) -> None:
        self.path = data_dir / "workspaces.sqlite3"
        self._lock = threading.RLock()
        self._shutdown_requested = threading.Event()
        data_dir.mkdir(parents=True, exist_ok=True)
        self._cleanup_stale_export_snapshots(data_dir)
        # Inspect an existing database before issuing any write-capable pragma,
        # DDL, or cleanup statement. This schema has no migrations.
        existing = self.path.exists()
        if existing:
            self._inspect_existing()
        with self._connect() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.execute("PRAGMA synchronous=NORMAL")
            db.execute("PRAGMA foreign_keys=ON")
            db.execute("PRAGMA busy_timeout=0")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS catalogs (
                    catalog_id TEXT PRIMARY KEY,
                    name TEXT COLLATE NOCASE UNIQUE, status TEXT NOT NULL DEFAULT 'working',
                    source_root TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS project_sources (
                    source_id TEXT PRIMARY KEY, catalog_id TEXT NOT NULL REFERENCES catalogs(catalog_id) ON DELETE CASCADE,
                    kind TEXT NOT NULL, display_name TEXT NOT NULL, native_path TEXT, source_identity TEXT NOT NULL,
                    created_at INTEGER NOT NULL, UNIQUE(catalog_id, source_identity)
                );
                CREATE TABLE IF NOT EXISTS images (
                    catalog_id TEXT NOT NULL REFERENCES catalogs(catalog_id) ON DELETE CASCADE,
                    source_id TEXT NOT NULL REFERENCES project_sources(source_id) ON DELETE CASCADE,
                    relative_path TEXT NOT NULL, image_id TEXT NOT NULL UNIQUE,
                    size_bytes INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
                    edited_filename TEXT,
                    hidden INTEGER NOT NULL DEFAULT 0, reviewed INTEGER NOT NULL DEFAULT 0,
                    source_blocked INTEGER NOT NULL DEFAULT 0,
                    candidate_revision INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
                    PRIMARY KEY(source_id, relative_path)
                );
                CREATE TABLE IF NOT EXISTS image_transforms (
                    image_id TEXT PRIMARY KEY REFERENCES images(image_id) ON DELETE CASCADE,
                    flip_horizontal INTEGER NOT NULL DEFAULT 0, flip_vertical INTEGER NOT NULL DEFAULT 0,
                    source_flip_horizontal INTEGER NOT NULL DEFAULT 0, source_flip_vertical INTEGER NOT NULL DEFAULT 0,
                    revision INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS candidates (
                    image_id TEXT NOT NULL REFERENCES images(image_id) ON DELETE CASCADE,
                    candidate_id TEXT NOT NULL, label_token TEXT NOT NULL, confidence REAL,
                    mask_png BLOB NOT NULL, enabled INTEGER NOT NULL, color TEXT NOT NULL,
                    source TEXT NOT NULL, origin TEXT NOT NULL, refinement TEXT,
                    role TEXT NOT NULL, forced INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY(image_id, candidate_id)
                );
                CREATE TABLE IF NOT EXISTS manual_edits (
                    image_id TEXT PRIMARY KEY REFERENCES images(image_id) ON DELETE CASCADE,
                    add_png BLOB, exclusion_png BLOB, exclusion_erase_png BLOB,
                    manual_enabled INTEGER NOT NULL DEFAULT 1,
                    exclusion_enabled INTEGER NOT NULL DEFAULT 1,
                    exclusion_erase_enabled INTEGER NOT NULL DEFAULT 1,
                    exclusion_forced INTEGER NOT NULL DEFAULT 1,
                    removed_candidate_ids TEXT NOT NULL DEFAULT '[]', candidate_revision INTEGER NOT NULL DEFAULT 0,
                    has_effective_mask INTEGER NOT NULL DEFAULT 0, history_json TEXT NOT NULL DEFAULT '{}',
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS candidate_metadata (
                    image_id TEXT NOT NULL REFERENCES images(image_id) ON DELETE CASCADE,
                    candidate_id TEXT NOT NULL, expand_px INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY(image_id, candidate_id)
                );
                CREATE TABLE IF NOT EXISTS history_entries (
                    entry_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    catalog_id TEXT NOT NULL REFERENCES catalogs(catalog_id) ON DELETE CASCADE,
                    image_id TEXT NOT NULL REFERENCES images(image_id) ON DELETE CASCADE,
                    group_id TEXT,
                    before_json TEXT NOT NULL,
                    after_json TEXT NOT NULL,
                    delta_json TEXT NOT NULL DEFAULT '{}',
                    created_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS history_groups (
                    group_id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('building','committed','failed')),
                    created_at INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS project_sources_identity ON project_sources(source_identity);
                CREATE INDEX IF NOT EXISTS images_catalog_source ON images(catalog_id,source_id,relative_path);
                CREATE INDEX IF NOT EXISTS images_source_relative_nocase ON images(source_id,relative_path COLLATE NOCASE);
                CREATE INDEX IF NOT EXISTS candidates_image_active ON candidates(image_id,deleted,candidate_id);
                CREATE INDEX IF NOT EXISTS history_entries_image_entry ON history_entries(image_id, entry_id);
                CREATE INDEX IF NOT EXISTS history_entries_group ON history_entries(group_id);
                CREATE TABLE IF NOT EXISTS history_candidate_refs (
                    entry_id INTEGER NOT NULL REFERENCES history_entries(entry_id) ON DELETE CASCADE,
                    image_id TEXT NOT NULL REFERENCES images(image_id) ON DELETE CASCADE,
                    candidate_id TEXT NOT NULL,
                    PRIMARY KEY(entry_id, candidate_id)
                );
                CREATE INDEX IF NOT EXISTS history_candidate_refs_image_candidate ON history_candidate_refs(image_id, candidate_id);
                CREATE TABLE IF NOT EXISTS history_cursors (
                    image_id TEXT PRIMARY KEY REFERENCES images(image_id) ON DELETE CASCADE,
                    entry_id INTEGER REFERENCES history_entries(entry_id) ON DELETE SET NULL
                );
                -- This operational receipt is intentionally independent of the
                -- workspace schema.  It lets an older workspace reopen while a
                -- source deletion is still being recovered or acknowledged.
                CREATE TABLE IF NOT EXISTS source_delete_operations (
                    token TEXT PRIMARY KEY,
                    state TEXT NOT NULL,
                    catalog_id TEXT,
                    workspace_id TEXT,
                    catalog_generation INTEGER NOT NULL,
                    requested_image_ids TEXT NOT NULL,
                    items_json TEXT NOT NULL,
                    result_json TEXT,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS browser_save_receipts (
                    token TEXT PRIMARY KEY, receipt_json TEXT NOT NULL, created_at INTEGER NOT NULL
                );
                CREATE TRIGGER IF NOT EXISTS project_image_insert AFTER INSERT ON images BEGIN
                    UPDATE catalogs SET updated_at=CAST(strftime('%s','now') AS INTEGER) * 1000000000 + CAST(substr(strftime('%f','now'), 4, 3) AS INTEGER) * 1000000 WHERE catalog_id=NEW.catalog_id;
                END;
                CREATE TRIGGER IF NOT EXISTS project_image_update AFTER UPDATE ON images BEGIN
                    UPDATE catalogs SET updated_at=CAST(strftime('%s','now') AS INTEGER) * 1000000000 + CAST(substr(strftime('%f','now'), 4, 3) AS INTEGER) * 1000000 WHERE catalog_id=NEW.catalog_id;
                END;
                CREATE TRIGGER IF NOT EXISTS project_source_delete AFTER DELETE ON project_sources
                WHEN OLD.kind='native-folder' BEGIN
                    UPDATE catalogs SET source_root=(
                        SELECT native_path FROM project_sources WHERE catalog_id=OLD.catalog_id AND kind='native-folder'
                        ORDER BY created_at DESC,source_id DESC LIMIT 1
                    ) WHERE catalog_id=OLD.catalog_id AND source_root=OLD.native_path COLLATE NOCASE;
                END;
                CREATE TRIGGER IF NOT EXISTS project_manual_insert AFTER INSERT ON manual_edits BEGIN
                    UPDATE catalogs SET updated_at=CAST(strftime('%s','now') AS INTEGER) * 1000000000 + CAST(substr(strftime('%f','now'), 4, 3) AS INTEGER) * 1000000
                    WHERE catalog_id=(SELECT catalog_id FROM images WHERE image_id=NEW.image_id);
                END;
                CREATE TRIGGER IF NOT EXISTS project_manual_update AFTER UPDATE ON manual_edits BEGIN
                    UPDATE catalogs SET updated_at=CAST(strftime('%s','now') AS INTEGER) * 1000000000 + CAST(substr(strftime('%f','now'), 4, 3) AS INTEGER) * 1000000
                    WHERE catalog_id=(SELECT catalog_id FROM images WHERE image_id=NEW.image_id);
                END;
                CREATE TRIGGER IF NOT EXISTS project_manual_delete AFTER DELETE ON manual_edits BEGIN
                    UPDATE catalogs SET updated_at=CAST(strftime('%s','now') AS INTEGER) * 1000000000 + CAST(substr(strftime('%f','now'), 4, 3) AS INTEGER) * 1000000
                    WHERE catalog_id=(SELECT catalog_id FROM images WHERE image_id=OLD.image_id);
                END;
                CREATE TRIGGER IF NOT EXISTS history_entry_delete AFTER DELETE ON history_entries BEGIN
                    DELETE FROM history_groups WHERE group_id=OLD.group_id
                      AND NOT EXISTS (SELECT 1 FROM history_entries WHERE group_id=OLD.group_id);
                END;
            """)
            columns = {str(row["name"]) for row in db.execute("PRAGMA table_info(images)")}
            if "edited_filename" not in columns:
                db.execute("ALTER TABLE images ADD COLUMN edited_filename TEXT")
            if "manual_revision" not in columns:
                db.execute("ALTER TABLE images ADD COLUMN manual_revision INTEGER NOT NULL DEFAULT 0")
            self._migrate_source_delete_operations(db)
            # Clean up legacy empty sources only when installing the trigger. A subsequent
            # connection can see a newly registered source while its import is still staged.
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='project_image_delete'").fetchone():
                db.execute("""DELETE FROM project_sources WHERE NOT EXISTS
                    (SELECT 1 FROM images WHERE source_id=project_sources.source_id)""")
                db.execute("""CREATE TRIGGER project_image_delete AFTER DELETE ON images
                    WHEN NOT EXISTS (SELECT 1 FROM images WHERE source_id=OLD.source_id) BEGIN
                        DELETE FROM project_sources WHERE source_id=OLD.source_id;
                    END""")
            db.execute("COMMIT")
            if not existing:
                db.execute("INSERT INTO meta(key, value) VALUES('schema_version', ?)", (str(self.VERSION),))

    @staticmethod
    def _cleanup_stale_export_snapshots(data_dir: Path) -> None:
        """Best-effort removal of export snapshots left by a forced stop."""
        try:
            snapshots = tuple(data_dir.glob("mozarie-export-*"))
        except OSError:
            return
        for snapshot in snapshots:
            try:
                if snapshot.is_dir() and not snapshot.is_symlink():
                    shutil.rmtree(snapshot, ignore_errors=True)
            except OSError:
                continue

    @classmethod
    def recreate(cls, data_dir: Path) -> None:
        """Explicitly discard only the workspace database and its SQLite sidecars."""
        path = data_dir / "workspaces.sqlite3"
        for target in (path, Path(f"{path}-wal"), Path(f"{path}-shm")):
            target.unlink(missing_ok=True)

    def _inspect_existing(self) -> None:
        """Read existing workspaces through SQLite's read-only URI mode."""
        try:
            uri = f"{self.path.resolve().as_uri()}?mode=ro"
            with sqlite3.connect(uri, uri=True, factory=_ClosingConnection) as db:
                db.row_factory = sqlite3.Row
                tables = {row["name"] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if "meta" not in tables:
                    raise WorkspaceOpenError(f"workspace database is not schema {self.VERSION}")
                version_row = db.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
                if version_row is None:
                    raise WorkspaceOpenError(f"workspace database is not schema {self.VERSION}")
                try:
                    version = int(version_row["value"])
                except (TypeError, ValueError) as exc:
                    raise WorkspaceOpenError(f"workspace database must be recreated for schema {self.VERSION}") from exc
                if version > self.VERSION:
                    raise WorkspaceOpenError(f"workspace database is newer than schema {self.VERSION}")
                if version != self.VERSION:
                    raise WorkspaceOpenError(f"workspace database must be recreated for schema {self.VERSION}")
                self._validate_schema(db, tables)
        except WorkspaceOpenError:
            raise
        except (OSError, sqlite3.DatabaseError) as exc:
            raise WorkspaceOpenError("workspace database cannot be opened") from exc

    @staticmethod
    def _validate_schema(db: sqlite3.Connection, tables: set[str]) -> None:
        required = {"meta", "catalogs", "project_sources", "images", "image_transforms", "candidates", "candidate_metadata", "manual_edits", "history_entries", "history_groups", "history_candidate_refs", "history_cursors"}
        if not required.issubset(tables):
            raise WorkspaceOpenError(f"workspace database must be recreated for schema {WorkspaceStore.VERSION}")
        if tuple(row[0] for row in db.execute("PRAGMA quick_check(1)")) != ("ok",):
            raise WorkspaceOpenError("workspace database cannot be opened")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise WorkspaceOpenError(f"workspace database must be recreated for schema {WorkspaceStore.VERSION}")
        meta = {str(row["name"]): row for row in db.execute("PRAGMA table_info(meta)")}
        catalogs = {str(row["name"]): row for row in db.execute("PRAGMA table_info(catalogs)")}
        images = {str(row["name"]): row for row in db.execute("PRAGMA table_info(images)")}
        transforms = {str(row["name"]): row for row in db.execute("PRAGMA table_info(image_transforms)")}
        history = {str(row["name"]): row for row in db.execute("PRAGMA table_info(history_entries)")}
        foreign = list(db.execute("PRAGMA foreign_key_list(images)"))
        indexes = list(db.execute("PRAGMA index_list(catalogs)"))
        name_unique_nocase = False
        for index in indexes:
            if not int(index["unique"]):
                continue
            index_name = str(index["name"]).replace('"', '""')
            columns = [
                (str(row["name"]), str(row["coll"]).upper())
                for row in db.execute(f'PRAGMA index_xinfo("{index_name}")')
                if int(row["key"])
            ]
            if columns == [("name", "NOCASE")]:
                name_unique_nocase = True
                break
        if (set(meta) != {"key", "value"} or str(meta["key"]["type"]).upper() != "TEXT" or not int(meta["key"]["pk"])
                or str(meta["value"]["type"]).upper() != "TEXT" or not int(meta["value"]["notnull"])
                or "catalog_id" not in catalogs or not int(catalogs["catalog_id"]["pk"])
                or not {"catalog_id", "source_id", "relative_path", "image_id", "size_bytes", "mtime_ns", "width", "height", "source_blocked"}.issubset(images)
                or set(transforms) != {"image_id", "flip_horizontal", "flip_vertical", "source_flip_horizontal", "source_flip_vertical", "revision"}
                or not {"entry_id", "catalog_id", "image_id", "before_json", "after_json", "delta_json", "created_at"}.issubset(history)
                or not foreign
                or not name_unique_nocase):
            raise WorkspaceOpenError(f"workspace database must be recreated for schema {WorkspaceStore.VERSION}")

    def _connect(self) -> sqlite3.Connection:
        db = sqlite3.connect(self.path, timeout=0, isolation_level=None, factory=_ClosingConnection)
        db._retry_cancel = self._shutdown_requested
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("PRAGMA foreign_keys=ON")
        db.execute("PRAGMA busy_timeout=0")
        return db

    def shutdown(self) -> None:
        """Release SQLite lock waiters when the application is stopping."""
        self._shutdown_requested.set()

    @staticmethod
    def _decode_png_mask(raw: bytes | None) -> Image.Image | None:
        """Read the same alpha/grayscale mask representation used at render time."""
        if raw is None:
            return None
        if not isinstance(raw, bytes) or not raw.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("workspace mask is not a PNG")
        try:
            with open_image(io.BytesIO(raw)) as image:
                if image.format != "PNG":
                    raise ValueError("workspace mask is not a PNG")
                image.load()
                if image.mode in {"RGBA", "LA"}:
                    return image.getchannel("A").point(lambda value: 255 if value else 0)
                if image.mode in {"L", "1"}:
                    return image.convert("L").point(lambda value: 255 if value else 0)
        except (MemoryError, OSError, UnidentifiedImageError) as exc:
            raise ValueError("workspace mask is not a PNG") from exc
        raise ValueError("workspace mask has no alpha or grayscale channel")

    @classmethod
    def _encode_png_mask(cls, raw: bytes | None) -> bytes | None:
        """Return the browser's canonical transparent-white binary PNG mask."""
        alpha = cls._decode_png_mask(raw)
        if alpha is None:
            return None
        image = Image.new("RGBA", alpha.size, (255, 255, 255, 0))
        image.putalpha(alpha)
        output = io.BytesIO()
        image.save(output, format="PNG")
        return output.getvalue()

    @classmethod
    def _require_png_mask(cls, raw: bytes | None) -> None:
        if raw is not None:
            cls._decode_png_mask(raw)

    @staticmethod
    def _candidate_row(row: sqlite3.Row) -> dict[str, Any]:
        """Hydrate candidate metadata without reading the mask BLOB."""
        value = row["expand_px"]
        if isinstance(value, bool) or not isinstance(value, int) or value < 0:
            raise ValueError("workspace candidate expand pixels are invalid")
        hydrated = dict(row); hydrated["expand_px"] = value
        return hydrated

    @staticmethod
    def _ensure_project_source_db(db: sqlite3.Connection, catalog_id: str, kind: str, display_name: str, identity: str) -> str:
        row = db.execute("SELECT source_id,kind FROM project_sources WHERE catalog_id=? AND source_identity=? COLLATE NOCASE", (catalog_id, identity)).fetchone()
        if row:
            if str(row["kind"]) != kind:
                raise ValueError("project source kind does not match")
            return str(row["source_id"])
        source_id = uuid.uuid4().hex
        db.execute("""INSERT INTO project_sources(source_id,catalog_id,kind,display_name,native_path,source_identity,created_at)
            VALUES(?,?,?,?,?,?,?)""", (source_id, catalog_id, kind, display_name, identity if kind == "native-folder" else None, identity, time.time_ns()))
        return source_id

    def ensure_project_source(self, catalog_id: str, *, kind: str, display_name: str, identity: str) -> str:
        if kind not in {"native-folder", "browser-directory", "browser-files"} or not identity:
            raise ValueError("invalid project source")
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if db.execute("SELECT 1 FROM catalogs WHERE catalog_id=?", (catalog_id,)).fetchone() is None:
                    raise ValueError("project is missing")
                source_id = self._ensure_project_source_db(db, catalog_id, kind, display_name, identity)
                db.execute("COMMIT")
                return source_id
            except Exception:
                db.execute("ROLLBACK")
                raise

    def resolve_browser_source(
        self,
        catalog_id: str,
        *,
        kind: str,
        display_name: str,
        source_identity: str,
        create: bool,
    ) -> tuple[str, bool]:
        """Resolve one browser selection to its durable source.

        A browser can send back a source ID it already received for this
        project.  That ID is authoritative and must never be rebound to a
        different project or source kind.  New browser handles are stored
        under their explicit ``browser:`` identity.
        """
        if kind not in {"browser-files", "browser-directory"} or not source_identity:
            raise ValueError("invalid browser source")
        identity = f"browser:{source_identity}"
        with self._lock, self._connect() as db:
            direct = db.execute(
                "SELECT source_id,catalog_id,kind FROM project_sources WHERE source_id=?",
                (source_identity,),
            ).fetchone()
            if direct is not None:
                if str(direct["catalog_id"]) != catalog_id or str(direct["kind"]) != kind:
                    raise ValueError("browser source does not belong to this project")
                return str(direct["source_id"]), False
            matched = db.execute(
                "SELECT source_id,kind FROM project_sources WHERE catalog_id=? AND source_identity=?",
                (catalog_id, identity),
            ).fetchone()
            if matched is not None:
                if str(matched["kind"]) != kind:
                    raise ValueError("project source kind does not match")
                return str(matched["source_id"]), False
            if not create:
                raise ValueError("browser source is missing")
            if db.execute("SELECT 1 FROM catalogs WHERE catalog_id=?", (catalog_id,)).fetchone() is None:
                raise ValueError("project is missing")
            return self._ensure_project_source_db(db, catalog_id, kind, display_name, identity), True

    def rollback_import(
        self, catalog_id: str, source_id: str, created_ids: list[str], *, delete_source: bool,
        transform_rollback: list[tuple[str, int, int, int]] | None = None,
    ) -> None:
        """Undo one failed import, including its source-transform reset."""
        unique_ids = list(dict.fromkeys(created_ids))
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                for chunk in _chunks(db, unique_ids, reserved_binds=2):
                    placeholders = ",".join("?" for _ in chunk)
                    db.execute(
                        f"DELETE FROM images WHERE catalog_id=? AND source_id=? AND image_id IN ({placeholders})",
                        [catalog_id, source_id, *chunk],
                    )
                if delete_source:
                    db.execute("""DELETE FROM project_sources
                        WHERE source_id=? AND catalog_id=?
                          AND NOT EXISTS (SELECT 1 FROM images WHERE source_id=?)""",
                               (source_id, catalog_id, source_id))
                for image_id, source_horizontal, source_vertical, revision in transform_rollback or []:
                    cursor = db.execute(
                        """UPDATE image_transforms SET source_flip_horizontal=?,source_flip_vertical=?,revision=?
                           WHERE image_id=? AND revision=?""",
                        (source_horizontal, source_vertical, revision, image_id, revision + 1),
                    )
                    if not cursor.rowcount:
                        raise RuntimeError("browser import transform rollback was superseded")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def catalog_exists(self, catalog_id: str) -> bool:
        with self._connect() as db:
            return db.execute("SELECT 1 FROM catalogs WHERE catalog_id=?", (catalog_id,)).fetchone() is not None

    @staticmethod
    def _project_row(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": str(row["catalog_id"]), "name": row["name"], "status": str(row["status"]),
            "sourceRoot": row["source_root"], "createdAt": int(row["created_at"]),
            "updatedAt": int(row["updated_at"]), "imageCount": int(row["image_count"]),
        }

    def projects(self, sort: str = "updated_desc") -> list[dict[str, Any]]:
        order = {
            "name_asc": "catalogs.name COLLATE NOCASE ASC, catalogs.updated_at DESC",
            "name_desc": "catalogs.name COLLATE NOCASE DESC, catalogs.updated_at DESC",
            "created_asc": "catalogs.created_at ASC", "created_desc": "catalogs.created_at DESC",
            "updated_asc": "catalogs.updated_at ASC", "updated_desc": "catalogs.updated_at DESC",
        }.get(sort, "catalogs.updated_at DESC")
        with self._connect() as db:
            rows = db.execute(f"""SELECT catalogs.*,COUNT(images.image_id) AS image_count FROM catalogs
                LEFT JOIN images ON images.catalog_id=catalogs.catalog_id
                WHERE catalogs.name IS NOT NULL
                GROUP BY catalogs.catalog_id ORDER BY {order}""").fetchall()
        return [self._project_row(row) for row in rows]

    def active_projectless_catalog(self) -> str | None:
        """Return the hidden durable workspace for the current unnamed screen."""
        with self._connect() as db:
            row = db.execute("SELECT value FROM meta WHERE key='active_projectless_catalog_id'").fetchone()
            if row is None:
                return None
            catalog_id = str(row["value"])
            exists = db.execute("SELECT 1 FROM catalogs WHERE catalog_id=? AND name IS NULL", (catalog_id,)).fetchone()
        return catalog_id if exists is not None else None

    def create_native_workspace(self, root: Path, records: list[Any], *, name: str | None = None) -> tuple[str, str, dict[str, dict[str, Any]]]:
        """Create a fresh workspace and its first native folder in one transaction."""
        catalog_id = uuid.uuid4().hex
        now = time.time_ns()
        identity = native_source_identity(root)
        stored: dict[str, dict[str, Any]] = {}
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                self._insert_catalog(db, catalog_id, name, str(root.resolve()), now)
                source_id = self._ensure_project_source_db(db, catalog_id, "native-folder", root.name or str(root), identity)
                for record in records:
                    image_id = str(getattr(record, "image_id", "")) or uuid.uuid4().hex
                    db.execute("INSERT INTO images(catalog_id,source_id,relative_path,image_id,size_bytes,mtime_ns,width,height,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                               (catalog_id, source_id, record.relative_path, image_id, record.size_bytes, record.mtime_ns,
                                int(getattr(record, "width", 0)), int(getattr(record, "height", 0)), now))
                    stored[str(record.relative_path)] = {
                        "image_id": image_id, "hidden": False, "reviewed": False, "revision": 0,
                        "changed": False, "created": True,
                    }
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return catalog_id, source_id, stored

    def create_projectless_browser_workspace(
        self, records: list[Any], *, kind: str, display_name: str, source_identity: str,
    ) -> tuple[str, str, dict[str, dict[str, Any]]]:
        """Create one unnamed browser workspace and its initial images atomically."""
        if kind not in {"browser-directory", "browser-files"} or not source_identity:
            raise ValueError("invalid browser workspace source")
        catalog_id = uuid.uuid4().hex
        now = time.time_ns()
        stored: dict[str, dict[str, Any]] = {}
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                db.execute("INSERT INTO catalogs(catalog_id,name,status,source_root,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                           (catalog_id, None, "working", None, now, now))
                source_id = self._ensure_project_source_db(db, catalog_id, kind, display_name, source_identity)
                for record in records:
                    image_id = str(getattr(record, "image_id", "")) or uuid.uuid4().hex
                    db.execute("INSERT INTO images(catalog_id,source_id,relative_path,image_id,size_bytes,mtime_ns,width,height,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                               (catalog_id, source_id, record.relative_path, image_id, record.size_bytes, record.mtime_ns,
                                int(getattr(record, "width", 0)), int(getattr(record, "height", 0)), now))
                    stored[str(record.relative_path)] = {
                        "image_id": image_id, "hidden": False, "reviewed": False, "revision": 0,
                        "changed": False, "created": True,
                    }
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return catalog_id, source_id, stored

    def activate_projectless_catalog(self, catalog_id: str) -> None:
        """Make one unnamed workspace the restart-visible workspace."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT 1 FROM catalogs WHERE catalog_id=? AND name IS NULL", (catalog_id,)).fetchone()
                if row is None:
                    raise ValueError("projectless workspace is missing")
                db.execute("INSERT INTO meta(key,value) VALUES('active_projectless_catalog_id',?) "
                           "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (catalog_id,))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def restore_active_projectless_catalog(self, previous_catalog_id: str | None, *, expected_catalog_id: str) -> None:
        """Restore the active pointer if a later live publication did not complete."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                current = db.execute("SELECT value FROM meta WHERE key='active_projectless_catalog_id'").fetchone()
                if current is None or str(current["value"]) != expected_catalog_id:
                    db.execute("COMMIT")
                    return
                if previous_catalog_id is None:
                    db.execute("DELETE FROM meta WHERE key='active_projectless_catalog_id'")
                else:
                    row = db.execute("SELECT 1 FROM catalogs WHERE catalog_id=? AND name IS NULL", (previous_catalog_id,)).fetchone()
                    if row is None:
                        raise ValueError("previous projectless workspace is missing")
                    db.execute("UPDATE meta SET value=? WHERE key='active_projectless_catalog_id'", (previous_catalog_id,))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def project(self, catalog_id: str) -> dict[str, Any] | None:
        with self._connect() as db:
            row = db.execute("""SELECT catalogs.*,COUNT(images.image_id) AS image_count FROM catalogs
                LEFT JOIN images ON images.catalog_id=catalogs.catalog_id WHERE catalogs.catalog_id=?
                GROUP BY catalogs.catalog_id""", (catalog_id,)).fetchone()
        return self._project_row(row) if row else None

    def project_sources(self, catalog_id: str) -> list[dict[str, Any]]:
        with self._connect() as db:
            rows = db.execute("""SELECT source_id,kind,display_name,native_path,source_identity
                FROM project_sources WHERE catalog_id=? ORDER BY created_at,source_id""", (catalog_id,)).fetchall()
        return [{"id": str(row["source_id"]), "kind": str(row["kind"]), "displayName": str(row["display_name"]),
                 "nativePath": row["native_path"], "identity": str(row["source_identity"])} for row in rows]

    def native_source(self, catalog_id: str, source_id: str) -> dict[str, Any]:
        with self._connect() as db:
            row = db.execute("""SELECT source_id,kind,display_name,native_path,source_identity
                FROM project_sources WHERE catalog_id=? AND source_id=?""", (catalog_id, source_id)).fetchone()
        if row is None or str(row["kind"]) != "native-folder":
            raise ProjectSourceUnavailableError("native project source is missing")
        return {"id": str(row["source_id"]), "kind": str(row["kind"]), "displayName": str(row["display_name"]),
                "nativePath": row["native_path"], "identity": str(row["source_identity"])}

    def rename_native_source_records(self, old_path: Path, new_path: Path) -> dict[str, str]:
        """Retarget every durable native-folder row that names one real file.

        A project can contain nested source roots, so matching `(source_id,
        relative_path)` is insufficient.  Resolve each native root and update
        all rows whose absolute source path is the file that was renamed.
        Image IDs remain stable, preserving all FK-owned candidates and history.
        """
        old_path = old_path.resolve()
        new_path = new_path.resolve()
        changed: dict[str, str] = {}
        now = time.time_ns()
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                rows = db.execute("""SELECT images.catalog_id,images.source_id,images.image_id,images.relative_path,
                    project_sources.native_path
                    FROM images JOIN project_sources ON project_sources.source_id=images.source_id
                    WHERE project_sources.kind='native-folder'""").fetchall()
                updates: list[tuple[str, str, str, str]] = []
                touched_catalogs: set[str] = set()
                for row in rows:
                    try:
                        root = Path(str(row["native_path"])).resolve()
                        actual = (root / safe_import_relative_path(str(row["relative_path"]))).resolve()
                        relative = new_path.relative_to(root).as_posix()
                    except (OSError, ValueError, ClientError):
                        continue
                    if actual != old_path:
                        continue
                    conflict = db.execute("""SELECT image_id FROM images
                        WHERE source_id=? AND relative_path=? COLLATE NOCASE AND image_id<>?""",
                        (str(row["source_id"]), relative, str(row["image_id"])),
                    ).fetchone()
                    if conflict is not None:
                        raise ValueError("renamed path conflicts with an existing catalog image")
                    updates.append((relative, str(row["catalog_id"]), str(row["source_id"]), str(row["image_id"])))
                    changed[str(row["image_id"])] = relative
                    touched_catalogs.add(str(row["catalog_id"]))
                if not updates:
                    raise ValueError("native source image is missing")
                db.executemany("""UPDATE images SET relative_path=?,updated_at=?
                    WHERE catalog_id=? AND source_id=? AND image_id=?""",
                    [(relative, now, catalog_id, source_id, image_id) for relative, catalog_id, source_id, image_id in updates],
                )
                db.executemany("UPDATE catalogs SET updated_at=? WHERE catalog_id=?", [(now, catalog_id) for catalog_id in touched_catalogs])
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return changed

    @staticmethod
    def _native_save_updates_db(
        db: sqlite3.Connection, old_path: Path, new_path: Path, *, mtime_ns: int, size_bytes: int,
        target_image_id: str, source_flip_horizontal: bool, source_flip_vertical: bool,
    ) -> dict[str, str]:
        """Retarget every durable native alias in the transaction that saves it."""
        old_path = old_path.resolve(); new_path = new_path.resolve()
        updates: list[tuple[str, str, str]] = []
        changed: dict[str, str] = {}
        for source in db.execute("SELECT source_id,native_path FROM project_sources WHERE kind='native-folder'"):
            try:
                root = Path(str(source["native_path"]))
                old_relative = old_path.relative_to(root).as_posix()
                new_relative = new_path.relative_to(root).as_posix()
            except (OSError, ValueError):
                continue
            row = db.execute("SELECT image_id FROM images WHERE source_id=? AND relative_path=? COLLATE NOCASE",
                             (source["source_id"], old_relative)).fetchone()
            if row is None:
                continue
            image_id = str(row["image_id"])
            conflict = db.execute("SELECT image_id FROM images WHERE source_id=? AND relative_path=? COLLATE NOCASE AND image_id<>?",
                                  (source["source_id"], new_relative, image_id)).fetchone()
            if conflict is not None:
                raise ValueError("saved path conflicts with an existing catalog image")
            updates.append((new_relative, str(source["source_id"]), image_id))
            changed[image_id] = new_relative
        if target_image_id not in changed:
            raise ValueError("native source image is missing")
        now = time.time_ns()
        for relative_path, source_id, image_id in updates:
            if image_id == target_image_id:
                db.execute("""UPDATE images SET relative_path=?,mtime_ns=?,size_bytes=?,edited_filename=NULL,updated_at=?
                    WHERE source_id=? AND image_id=?""", (relative_path, mtime_ns, size_bytes, now, source_id, image_id))
            else:
                db.execute("""UPDATE images SET relative_path=?,mtime_ns=?,size_bytes=?,updated_at=?
                    WHERE source_id=? AND image_id=?""", (relative_path, mtime_ns, size_bytes, now, source_id, image_id))
                db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
                    SELECT image_id,0,0,?,?,1 FROM images WHERE image_id=? ON CONFLICT(image_id) DO UPDATE SET
                    source_flip_horizontal=excluded.source_flip_horizontal,source_flip_vertical=excluded.source_flip_vertical,
                    revision=image_transforms.revision+1""", (int(source_flip_horizontal), int(source_flip_vertical), image_id))
        return changed

    def browser_numbering_overlap(self, catalog_id: str, targets: dict[tuple[str, str], str]) -> bool:
        """Also consider registered files that have not yet been restored into the session."""
        selected = set(targets.values())
        overlap = False
        with self._connect() as db:
            for source, path, owner in db.execute(
                "SELECT source_id,relative_path,image_id FROM images WHERE catalog_id=?", (catalog_id,)
            ):
                target = targets.get((source, path.casefold()))
                if target is not None and target != owner:
                    if owner not in selected:
                        raise ClientError("保存対象外の画像と登録名が重複します。", "browser_numbering_source_conflict")
                    overlap = True
        return overlap

    def rename_browser_source_record(self, catalog_id: str, source_id: str, image_id: str, relative_path: str) -> None:
        """Update the one FSA-backed source row after its real handle moved."""
        relative_path = safe_import_relative_path(relative_path).as_posix()
        now = time.time_ns()
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                conflict = db.execute("""SELECT image_id FROM images
                    WHERE catalog_id=? AND source_id=? AND relative_path=? COLLATE NOCASE AND image_id<>?""",
                    (catalog_id, source_id, relative_path, image_id),
                ).fetchone()
                if conflict is not None:
                    raise ValueError("renamed path conflicts with an existing catalog image")
                cursor = db.execute("""UPDATE images SET relative_path=?,updated_at=?
                    WHERE catalog_id=? AND source_id=? AND image_id=?""",
                    (relative_path, now, catalog_id, source_id, image_id),
                )
                if not cursor.rowcount:
                    raise ValueError("browser source image is missing")
                db.execute("UPDATE catalogs SET updated_at=? WHERE catalog_id=?", (now, catalog_id))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def image_relative_path(self, image_id: str) -> str | None:
        """Return the persisted path for rename recovery without loading a catalogue."""
        with self._connect() as db:
            row = db.execute("SELECT relative_path FROM images WHERE image_id=?", (image_id,)).fetchone()
        return str(row["relative_path"]) if row is not None else None

    def set_image_edited_filename(self, image_id: str, filename: str | None) -> None:
        """Persist an output-only basename without touching the source identity."""
        with self._lock, self._connect() as db:
            cursor = db.execute(
                "UPDATE images SET edited_filename=?,updated_at=? WHERE image_id=?",
                (filename, time.time_ns(), image_id),
            )
            if not cursor.rowcount:
                raise ValueError("workspace image is missing")

    def native_image_path(self, image_id: str) -> Path | None:
        with self._connect() as db:
            row = db.execute("""SELECT images.relative_path,project_sources.native_path
                FROM images JOIN project_sources ON project_sources.source_id=images.source_id
                WHERE images.image_id=? AND project_sources.kind='native-folder'""", (image_id,)).fetchone()
        if row is None or row["native_path"] is None:
            return None
        try:
            return (Path(str(row["native_path"])) / safe_import_relative_path(str(row["relative_path"]))).resolve()
        except (OSError, ClientError):
            return None

    def relink_native_source(
        self, catalog_id: str, source_id: str, root: Path, records: list[Any], *, allow_new: bool,
        transform_rollback: list[tuple[str, int, int, int]] | None = None,
    ) -> dict[str, dict[str, Any]]:
        identity = native_source_identity(root)
        incoming_paths = {str(record.relative_path) for record in records}
        def update_source(db: sqlite3.Connection, now: int) -> None:
            source = db.execute("SELECT kind FROM project_sources WHERE catalog_id=? AND source_id=?", (catalog_id, source_id)).fetchone()
            if source is None or str(source["kind"]) != "native-folder":
                raise ProjectSourceUnavailableError("native project source is missing")
            conflict = db.execute("""SELECT source_id FROM project_sources
                WHERE catalog_id=? AND kind='native-folder' AND source_identity=? COLLATE NOCASE AND source_id<>?""",
                                  (catalog_id, identity, source_id)).fetchone()
            if conflict is not None:
                raise ProjectSourcePathConflictError("native project source path already belongs to this project")
            existing_paths = {str(row["relative_path"]) for row in db.execute(
                "SELECT relative_path FROM images WHERE catalog_id=? AND source_id=?", (catalog_id, source_id)
            )}
            if existing_paths and not existing_paths.intersection(incoming_paths):
                raise ProjectSourceNoMatchError("replacement native project source has no matching images")
            db.execute("""UPDATE project_sources SET display_name=?,native_path=?,source_identity=?
                WHERE catalog_id=? AND source_id=?""", (root.name or identity, identity, identity, catalog_id, source_id))
            db.execute("UPDATE catalogs SET source_root=?,updated_at=? WHERE catalog_id=?", (identity, now, catalog_id))
        return self.reconcile_images(
            catalog_id, records, source_id=source_id, allow_new=allow_new,
            before_reconcile=update_source, transform_rollback=transform_rollback,
        )

    def rollback_native_relink(
        self, catalog_id: str, source_id: str, previous_source: dict[str, Any], previous_project: dict[str, Any],
        transform_rollback: list[tuple[str, int, int, int]],
    ) -> None:
        """Restore the durable source metadata when its live publication fails."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                cursor = db.execute(
                    """UPDATE project_sources SET display_name=?,native_path=?,source_identity=?
                       WHERE catalog_id=? AND source_id=? AND kind='native-folder'""",
                    (
                        previous_source["displayName"], previous_source["nativePath"], previous_source["identity"],
                        catalog_id, source_id,
                    ),
                )
                if not cursor.rowcount:
                    raise ProjectSourceUnavailableError("native project source is missing")
                db.execute(
                    "UPDATE catalogs SET source_root=?,updated_at=? WHERE catalog_id=?",
                    (previous_project["sourceRoot"], previous_project["updatedAt"], catalog_id),
                )
                for image_id, source_horizontal, source_vertical, revision in transform_rollback:
                    cursor = db.execute(
                        """UPDATE image_transforms SET source_flip_horizontal=?,source_flip_vertical=?,revision=?
                           WHERE image_id=? AND revision=?""",
                        (source_horizontal, source_vertical, revision, image_id, revision + 1),
                    )
                    if not cursor.rowcount:
                        raise RuntimeError("native relink transform rollback was superseded")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def reconcile_native_source(self, catalog_id: str, source_id: str, root: Path, records: list[Any]) -> dict[str, dict[str, Any]]:
        identity = str(root.resolve())

        def update_root(db: sqlite3.Connection, now: int) -> None:
            db.execute("UPDATE catalogs SET source_root=?,updated_at=? WHERE catalog_id=?", (identity, now, catalog_id))

        return self.reconcile_images(catalog_id, records, source_id=source_id, before_reconcile=update_root)

    def catalog_order(self, catalog_id: str, *, added: bool = False) -> list[str]:
        with self._connect() as db:
            # Imports insert new rows; renames and source reconciliation update them in place.
            remaining = dict.fromkeys(row["image_id"] for row in db.execute(
                "SELECT image_id FROM images WHERE catalog_id=? ORDER BY rowid", (catalog_id,)))
            if added:
                return list(remaining)
            row = db.execute("SELECT value FROM meta WHERE key=?", (f"catalog_order:{catalog_id}",)).fetchone()
        ordered = []
        if row:
            for image_id in json.loads(row["value"]):
                if image_id in remaining:
                    ordered.append(image_id)
                    del remaining[image_id]
        return ordered + list(remaining)

    def set_catalog_order(self, catalog_id: str, image_ids: list[str]) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)",
                       (f"catalog_order:{catalog_id}", json.dumps(image_ids)))

    def project_deletion_images(self, catalog_id: str) -> list[dict[str, Any]]:
        with self._connect() as db:
            rows = db.execute("""SELECT image_id AS id, source_id AS sourceId, relative_path AS relativePath,
                size_bytes AS sizeBytes, mtime_ns AS mtimeNs, source_blocked AS blocked
                FROM images WHERE catalog_id=? ORDER BY image_id""", (catalog_id,)).fetchall()
        return [dict(row) for row in rows]

    def project_images(self, catalog_id: str) -> list[dict[str, Any]]:
        with self._connect() as db:
            rows = db.execute("""SELECT images.image_id,images.relative_path,images.width,images.height,
                project_sources.display_name,images.source_id FROM images JOIN project_sources ON project_sources.source_id=images.source_id
                WHERE images.catalog_id=? ORDER BY project_sources.display_name COLLATE NOCASE,images.relative_path COLLATE NOCASE,images.image_id""", (catalog_id,)).fetchall()
        return [{"id": str(row["image_id"]), "relativePath": str(row["relative_path"]), "width": int(row["width"]), "height": int(row["height"]),
                 "sourceId": str(row["source_id"]), "sourceDisplay": str(row["display_name"])} for row in rows]

    def project_image(self, image_id: str) -> dict[str, Any] | None:
        with self._connect() as db:
            row = db.execute("""SELECT images.image_id,images.relative_path,images.width,images.height,images.hidden,images.source_id,project_sources.display_name
                FROM images JOIN project_sources ON project_sources.source_id=images.source_id WHERE images.image_id=?""", (image_id,)).fetchone()
        return {"id": str(row["image_id"]), "relativePath": str(row["relative_path"]), "width": int(row["width"]), "height": int(row["height"]),
                "hidden": bool(row["hidden"]), "sourceId": str(row["source_id"]), "sourceDisplay": str(row["display_name"])} if row else None

    def project_has_image(self, catalog_id: str, image_id: str) -> bool:
        with self._connect() as db:
            return db.execute("SELECT 1 FROM images WHERE catalog_id=? AND image_id=?", (catalog_id, image_id)).fetchone() is not None

    def image_states(self, image_ids: list[str]) -> dict[str, dict[str, Any]]:
        if not image_ids:
            return {}
        result: dict[str, dict[str, Any]] = {}
        with self._connect() as db:
            for chunk in _chunks(db, image_ids):
                placeholders = ",".join("?" for _ in chunk)
                rows = db.execute(f"""SELECT images.image_id,images.hidden,images.reviewed,images.edited_filename,
                    transform.flip_horizontal,transform.flip_vertical,transform.source_flip_horizontal,
                    transform.source_flip_vertical,transform.revision AS transform_revision
                    FROM images LEFT JOIN image_transforms AS transform ON transform.image_id=images.image_id
                    WHERE images.image_id IN ({placeholders})""", chunk)
                for row in rows:
                    result[str(row["image_id"])] = {
                        "hidden": bool(row["hidden"]), "reviewed": bool(row["reviewed"]),
                        "edited_filename": row["edited_filename"],
                        "flip_horizontal": bool(row["flip_horizontal"]) if row["flip_horizontal"] is not None else False,
                        "flip_vertical": bool(row["flip_vertical"]) if row["flip_vertical"] is not None else False,
                        "source_flip_horizontal": bool(row["source_flip_horizontal"]) if row["source_flip_horizontal"] is not None else False,
                        "source_flip_vertical": bool(row["source_flip_vertical"]) if row["source_flip_vertical"] is not None else False,
                        "transform_revision": int(row["transform_revision"]) if row["transform_revision"] is not None else 0,
                    }
        return result

    @staticmethod
    def _insert_catalog(db: sqlite3.Connection, catalog_id: str, name: str | None, source_root: str | None, now: int) -> None:
        clean_name = name.strip() if isinstance(name, str) else ""
        if name is not None and not clean_name:
            raise ValueError("project name is required")
        try:
            db.execute("INSERT INTO catalogs(catalog_id,name,status,source_root,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                       (catalog_id, clean_name or None, "working", source_root, now, now))
        except sqlite3.IntegrityError as exc:
            raise ProjectNameAlreadyExistsError("project name already exists") from exc

    def create_project(self, name: str | None = None, source_root: str | None = None) -> dict[str, Any]:
        now = time.time_ns(); catalog_id = uuid.uuid4().hex
        with self._lock, self._connect() as db:
            self._insert_catalog(db, catalog_id, name, source_root, now)
        return self.project(catalog_id) or {}

    def promote_projectless(
        self,
        name: str,
        sources: list[tuple[str, str, str, list[Any]]],
        candidates: dict[str, list[Any]],
        revisions: dict[str, int],
        effective_masks: dict[str, bool],
        manual_drafts: dict[str, dict[str, Any]],
        decoder: Any,
        project_id: str,
    ) -> tuple[dict[str, Any], dict[str, str]]:
        """Persist a projectless catalogue in one SQLite transaction."""
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("project name is required")
        if len(project_id) != 32 or any(char not in "0123456789abcdef" for char in project_id):
            raise ValueError("project id is invalid")
        catalog_id = project_id
        now = time.time_ns()
        source_root = next((identity for kind, identity, _display_name, _members in sources if kind == "native-folder"), None)
        source_ids: dict[str, str] = {}
        records: list[Any] = []
        project: dict[str, Any] | None = None
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                try:
                    db.execute(
                        "INSERT INTO catalogs(catalog_id,name,status,source_root,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                        (catalog_id, clean_name, "working", source_root, now, now),
                    )
                except sqlite3.IntegrityError as exc:
                    raise ProjectNameAlreadyExistsError("project name already exists") from exc
                for kind, identity, display_name, members in sources:
                    source_id = self._ensure_project_source_db(db, catalog_id, kind, display_name, identity)
                    for record in members:
                        db.execute(
                            "INSERT INTO images(catalog_id,source_id,relative_path,image_id,size_bytes,mtime_ns,width,height,hidden,reviewed,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                            (catalog_id, source_id, record.relative_path, record.image_id, record.size_bytes,
                             record.mtime_ns, record.width, record.height, int(record.hidden), int(record.reviewed), now),
                        )
                        if record.flip_horizontal or record.flip_vertical or record.source_flip_horizontal or record.source_flip_vertical or record.transform_revision:
                            db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
                                VALUES(?,?,?,?,?,?)""", (record.image_id, int(record.flip_horizontal), int(record.flip_vertical),
                                int(record.source_flip_horizontal), int(record.source_flip_vertical), record.transform_revision))
                        source_ids[record.image_id] = source_id
                        records.append(record)
                for record in records:
                    image_id = record.image_id
                    snapshot = candidates.get(image_id, [])
                    revision = revisions.get(image_id, 0)
                    if snapshot or revision:
                        before = self._history_state_db(db, image_id)
                        db.execute("UPDATE images SET candidate_revision=?,updated_at=? WHERE image_id=?", (revision, time.time_ns(), image_id))
                        for candidate in snapshot:
                            with candidate.mask_path.open("rb") as handle:
                                mask = handle.read()
                            self._require_png_mask(mask)
                            db.execute(
                                """INSERT INTO candidates(image_id,candidate_id,label_token,confidence,mask_png,enabled,color,source,origin,refinement,role,forced,deleted)
                                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)""",
                                (image_id, candidate.candidate_id, candidate.label_token, candidate.confidence, mask,
                                 int(candidate.enabled), candidate.color, candidate.source, candidate.origin,
                                 candidate.refinement, candidate.role.value, int(candidate.forced)),
                            )
                            db.execute(
                                "INSERT INTO candidate_metadata(image_id,candidate_id,expand_px) VALUES(?,?,?)",
                                (image_id, candidate.candidate_id, int(candidate.expand_px)),
                            )
                        self._update_manual_candidate_state(
                            db, image_id, revision,
                            {candidate.candidate_id for candidate in snapshot},
                            bool(effective_masks.get(image_id, False)),
                        )
                        self._record_history_db(db, image_id, before, self._history_state_db(db, image_id))
                    draft = manual_drafts.get(image_id)
                    if draft is not None:
                        self._save_manual_db(db, image_id, draft, decoder)
                row = db.execute("""SELECT catalogs.*,COUNT(images.image_id) AS image_count FROM catalogs
                    LEFT JOIN images ON images.catalog_id=catalogs.catalog_id WHERE catalogs.catalog_id=?
                    GROUP BY catalogs.catalog_id""", (catalog_id,)).fetchone()
                project = self._project_row(row)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        if project is None:
            raise RuntimeError("project promotion failed")
        return project, source_ids

    def name_project(self, catalog_id: str, name: str) -> dict[str, Any]:
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("project name is required")
        with self._lock, self._connect() as db:
            try:
                cursor = db.execute("UPDATE catalogs SET name=?,updated_at=? WHERE catalog_id=?", (clean_name, time.time_ns(), catalog_id))
            except sqlite3.IntegrityError as exc:
                raise ProjectNameAlreadyExistsError("project name already exists") from exc
            if not cursor.rowcount:
                raise ValueError("project is missing")
            db.execute("DELETE FROM meta WHERE key='active_projectless_catalog_id' AND value=?", (catalog_id,))
        return self.project(catalog_id) or {}

    def set_project_status(self, catalog_id: str, status: str) -> dict[str, Any]:
        if status not in {"working", "completed"}:
            raise ValueError("invalid project status")
        with self._lock, self._connect() as db:
            cursor = db.execute("UPDATE catalogs SET status=?,updated_at=? WHERE catalog_id=?", (status, time.time_ns(), catalog_id))
            if not cursor.rowcount:
                raise ValueError("project is missing")
        return self.project(catalog_id) or {}

    def projects_for_source_root(self, source_root: str, exclude_catalog: str | None = None) -> list[dict[str, Any]]:
        with self._connect() as db:
            sql = """SELECT catalogs.*,COUNT(images.image_id) AS image_count FROM catalogs
                JOIN project_sources ON project_sources.catalog_id=catalogs.catalog_id
                LEFT JOIN images ON images.catalog_id=catalogs.catalog_id WHERE project_sources.source_identity=? COLLATE NOCASE
                AND catalogs.name IS NOT NULL"""
            values: list[Any] = [source_root]
            if exclude_catalog:
                sql += " AND catalogs.catalog_id<>?"; values.append(exclude_catalog)
            sql += " GROUP BY catalogs.catalog_id ORDER BY catalogs.updated_at DESC"
            rows = db.execute(sql, values).fetchall()
        return [self._project_row(row) for row in rows]

    def delete_project(self, catalog_id: str) -> list[str]:
        """Permanently remove one explicit project and all of its workspace rows."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                image_ids = [str(row["image_id"]) for row in db.execute(
                    "SELECT image_id FROM images WHERE catalog_id=?", (catalog_id,)
                )]
                db.execute("DELETE FROM meta WHERE key='active_projectless_catalog_id' AND value=?", (catalog_id,))
                db.execute("DELETE FROM meta WHERE key=?", (f"catalog_order:{catalog_id}",))
                cursor = db.execute("DELETE FROM catalogs WHERE catalog_id=?", (catalog_id,))
                if not cursor.rowcount:
                    raise ValueError("project is missing")
                db.execute("COMMIT")
                return image_ids
            except Exception:
                db.execute("ROLLBACK")
                raise

    def reconcile_images(
        self,
        catalog_id: str,
        records: list[Any],
        source_id: str | None = None,
        *,
        allow_new: bool = True,
        before_reconcile: Any | None = None,
        transform_rollback: list[tuple[str, int, int, int]] | None = None,
    ) -> dict[str, dict[str, Any]]:
        """Return durable state by path without silently discarding edits."""
        now = time.time_ns()
        result: dict[str, dict[str, Any]] = {}
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if before_reconcile is not None:
                    before_reconcile(db, now)
                if not records:
                    db.execute("COMMIT")
                    return result
                if source_id is None:
                    # Browser imports have one deterministic source per
                    # project.  Avoid an extra read in large folder imports.
                    source_id = f"browser-{catalog_id}"
                    db.execute("""INSERT OR IGNORE INTO project_sources(source_id,catalog_id,kind,display_name,native_path,source_identity,created_at)
                    VALUES(?,?,?,?,?,?,?)""", (source_id, catalog_id, "browser-files", "browser-files", None, f"browser:{catalog_id}", now))
                elif db.execute("SELECT 1 FROM project_sources WHERE source_id=? AND catalog_id=?", (source_id, catalog_id)).fetchone() is None:
                    raise ValueError("project source is missing")
                db.execute("""CREATE TEMP TABLE IF NOT EXISTS workspace_reconcile_records(
                    relative_path TEXT PRIMARY KEY,size_bytes INTEGER NOT NULL,mtime_ns INTEGER NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL)""")
                db.execute("DELETE FROM workspace_reconcile_records")
                db.executemany("INSERT INTO workspace_reconcile_records(relative_path,size_bytes,mtime_ns,width,height) VALUES(?,?,?,?,?)", (
                    (record.relative_path, record.size_bytes, record.mtime_ns, int(getattr(record, "width", 0)), int(getattr(record, "height", 0)))
                    for record in records
                ))
                # Imports arrive one file at a time; drive the indexed lookup
                # from incoming rows instead of scanning the growing source.
                existing = {
                    str(row["relative_path"]): row for row in db.execute("""SELECT images.*,
                        transform.flip_horizontal AS transform_flip_horizontal,
                        transform.flip_vertical AS transform_flip_vertical,
                        transform.source_flip_horizontal AS transform_source_flip_horizontal,
                        transform.source_flip_vertical AS transform_source_flip_vertical,
                        transform.revision AS transform_revision
                        FROM workspace_reconcile_records AS incoming CROSS JOIN images
                        LEFT JOIN image_transforms AS transform ON transform.image_id=images.image_id
                        WHERE images.source_id=? AND images.relative_path=incoming.relative_path""", (source_id,))
                }
                requested_ids = {
                    str(getattr(record, "image_id", ""))
                    for record in records
                    if str(getattr(record, "image_id", ""))
                }
                used_ids = {}
                if requested_ids:
                    for chunk in _chunks(db, list(requested_ids)):
                        placeholders = ",".join("?" for _ in chunk)
                        used_ids.update({
                            str(row["image_id"]): row
                            for row in db.execute(
                                f"SELECT image_id,catalog_id,source_id,relative_path FROM images WHERE image_id IN ({placeholders})",
                                chunk,
                            )
                        })
                for record in records:
                    row = existing.get(record.relative_path)
                    if row is None:
                        if not allow_new:
                            continue
                        # A projectless session owns a real, opaque image ID
                        # already.  Promoting it to a project must preserve
                        # that identity so its current editor state can be
                        # written without a client-side remap.
                        image_id = str(getattr(record, "image_id", "")) or uuid.uuid4().hex
                        owner = used_ids.get(image_id)
                        if owner is not None:
                            raise ValueError("image identity already belongs to another source")
                        db.execute("INSERT INTO images(catalog_id,source_id,relative_path,image_id,size_bytes,mtime_ns,width,height,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                                   (catalog_id, source_id, record.relative_path, image_id, record.size_bytes, record.mtime_ns, int(getattr(record, "width", 0)), int(getattr(record, "height", 0)), now))
                        result[record.relative_path] = {
                            "image_id": image_id, "hidden": False, "reviewed": False,
                            "revision": 0, "changed": False, "created": True, "edited_filename": None,
                        }
                        continue
                    width, height = int(getattr(record, "width", 0)), int(getattr(record, "height", 0))
                    changed = int(row["size_bytes"]) != record.size_bytes or int(row["mtime_ns"]) != record.mtime_ns or int(row["width"]) != width or int(row["height"]) != height
                    dimensions_changed = int(row["width"]) != width or int(row["height"]) != height
                    # Keep the old baseline until the user accepts the source
                    # change in the warning dialog. This makes a reopened
                    # project warn again instead of silently normalising it.
                    if changed:
                        # An outside write has no Mozarie transform contract;
                        # never compensate it as if it had been our bake.
                        if transform_rollback is not None and row["transform_revision"] is not None:
                            transform_rollback.append((
                                str(row["image_id"]), int(row["transform_source_flip_horizontal"]),
                                int(row["transform_source_flip_vertical"]), int(row["transform_revision"]),
                            ))
                        db.execute("UPDATE image_transforms SET source_flip_horizontal=0,source_flip_vertical=0,revision=revision+1 WHERE image_id=?", (row["image_id"],))
                    result[record.relative_path] = {
                        "image_id": row["image_id"], "hidden": bool(row["hidden"]),
                        "reviewed": bool(row["reviewed"]),
                        "edited_filename": row["edited_filename"],
                        "revision": int(row["candidate_revision"]),
                        "changed": changed or bool(row["source_blocked"]),
                        "dimensions_changed": dimensions_changed or bool(row["source_blocked"]),
                        "flip_horizontal": bool(row["transform_flip_horizontal"]) if row["transform_flip_horizontal"] is not None else False,
                        "flip_vertical": bool(row["transform_flip_vertical"]) if row["transform_flip_vertical"] is not None else False,
                        "source_flip_horizontal": False if changed else bool(row["transform_source_flip_horizontal"]),
                        "source_flip_vertical": False if changed else bool(row["transform_source_flip_vertical"]),
                        "transform_revision": (int(row["transform_revision"]) + 1 if changed else int(row["transform_revision"])) if row["transform_revision"] is not None else 0,
                        "created": False,
                    }
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return result

    @staticmethod
    def _reconciled_source_state(row: sqlite3.Row, record: Any) -> dict[str, Any]:
        width, height = int(getattr(record, "width", 0)), int(getattr(record, "height", 0))
        changed = (int(row["size_bytes"]) != record.size_bytes or int(row["mtime_ns"]) != record.mtime_ns
                   or int(row["width"]) != width or int(row["height"]) != height)
        return {
            "image_id": row["image_id"], "hidden": bool(row["hidden"]),
            "reviewed": bool(row["reviewed"]),
            "edited_filename": row["edited_filename"],
            "revision": int(row["candidate_revision"]),
            "changed": changed or bool(row["source_blocked"]),
            "dimensions_changed": int(row["width"]) != width or int(row["height"]) != height or bool(row["source_blocked"]),
            "flip_horizontal": bool(row["transform_flip_horizontal"]) if row["transform_flip_horizontal"] is not None else False,
            "flip_vertical": bool(row["transform_flip_vertical"]) if row["transform_flip_vertical"] is not None else False,
            "source_flip_horizontal": bool(row["transform_source_flip_horizontal"]) if row["transform_source_flip_horizontal"] is not None else False,
            "source_flip_vertical": bool(row["transform_source_flip_vertical"]) if row["transform_source_flip_vertical"] is not None else False,
            "transform_revision": int(row["transform_revision"]) if row["transform_revision"] is not None else 0,
            "created": False,
        }

    @staticmethod
    def _source_rows(db: sqlite3.Connection, catalog_id: str, source_id: str) -> dict[str, sqlite3.Row]:
        source = db.execute("SELECT 1 FROM project_sources WHERE source_id=? AND catalog_id=?", (source_id, catalog_id)).fetchone()
        if source is None:
            raise ValueError("project source is missing")
        rows = db.execute("""SELECT images.*,transform.flip_horizontal AS transform_flip_horizontal,
            transform.flip_vertical AS transform_flip_vertical,transform.source_flip_horizontal AS transform_source_flip_horizontal,
            transform.source_flip_vertical AS transform_source_flip_vertical,transform.revision AS transform_revision
            FROM images LEFT JOIN image_transforms AS transform ON transform.image_id=images.image_id
            WHERE images.catalog_id=? AND images.source_id=?""", (catalog_id, source_id))
        return {str(row["relative_path"]): row for row in rows}

    def preview_reconcile_images(self, catalog_id: str, source_id: str, records: list[Any]) -> dict[str, dict[str, Any]]:
        """Read the durable state needed to stage a project open without writing it."""
        with self._lock, self._connect() as db:
            existing = self._source_rows(db, catalog_id, source_id)
        return {
            str(record.relative_path): self._reconciled_source_state(row, record)
            for record in records
            if (row := existing.get(str(record.relative_path))) is not None
        }

    def reconcile_project_open(self, catalog_id: str, sources: list[tuple[str, Path, list[Any]]], *, resume: bool) -> tuple[dict[str, dict[str, dict[str, Any]]], dict[str, Any], dict[str, Any]]:
        """Commit every staged native source and retain a guarded rollback state."""
        results: dict[str, dict[str, dict[str, Any]]] = {}
        now = time.time_ns()
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                catalog = db.execute("SELECT source_root,status,updated_at FROM catalogs WHERE catalog_id=?", (catalog_id,)).fetchone()
                if catalog is None:
                    raise ValueError("project is missing")
                rollback = {
                    "source_root": catalog["source_root"], "status": str(catalog["status"]),
                    "updated_at": int(catalog["updated_at"]), "applied_at": now, "transforms": [],
                }
                for source_id, root, records in sources:
                    db.execute("UPDATE catalogs SET source_root=?,updated_at=? WHERE catalog_id=?", (str(root.resolve()), now, catalog_id))
                    existing = self._source_rows(db, catalog_id, source_id)
                    source_result: dict[str, dict[str, Any]] = {}
                    for record in records:
                        row = existing.get(str(record.relative_path))
                        if row is None:
                            continue
                        width, height = int(getattr(record, "width", 0)), int(getattr(record, "height", 0))
                        changed = (int(row["size_bytes"]) != record.size_bytes or int(row["mtime_ns"]) != record.mtime_ns
                                   or int(row["width"]) != width or int(row["height"]) != height)
                        if changed:
                            if row["transform_revision"] is not None:
                                rollback["transforms"].append((
                                    str(row["image_id"]), int(row["transform_source_flip_horizontal"]),
                                    int(row["transform_source_flip_vertical"]), int(row["transform_revision"]),
                                ))
                            db.execute("UPDATE image_transforms SET source_flip_horizontal=0,source_flip_vertical=0,revision=revision+1 WHERE image_id=?", (row["image_id"],))
                            row = db.execute("""SELECT images.*,transform.flip_horizontal AS transform_flip_horizontal,
                                transform.flip_vertical AS transform_flip_vertical,transform.source_flip_horizontal AS transform_source_flip_horizontal,
                                transform.source_flip_vertical AS transform_source_flip_vertical,transform.revision AS transform_revision
                                FROM images LEFT JOIN image_transforms AS transform ON transform.image_id=images.image_id
                                WHERE images.image_id=?""", (row["image_id"],)).fetchone()
                        source_result[str(record.relative_path)] = self._reconciled_source_state(row, record)
                    results[source_id] = source_result
                if resume:
                    cursor = db.execute("UPDATE catalogs SET status='working',updated_at=? WHERE catalog_id=?", (now, catalog_id))
                    if not cursor.rowcount:
                        raise ValueError("project is missing")
                row = db.execute("""SELECT catalogs.*,COUNT(images.image_id) AS image_count FROM catalogs
                    LEFT JOIN images ON images.catalog_id=catalogs.catalog_id WHERE catalogs.catalog_id=?
                    GROUP BY catalogs.catalog_id""", (catalog_id,)).fetchone()
                if row is None:
                    raise ValueError("project is missing")
                project = self._project_row(row)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return results, project, rollback

    def rollback_project_open(self, catalog_id: str, rollback: dict[str, Any]) -> None:
        """Undo a just-published open only while no later durable write intervened."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                cursor = db.execute(
                    "UPDATE catalogs SET source_root=?,status=?,updated_at=? WHERE catalog_id=? AND updated_at=?",
                    (rollback["source_root"], rollback["status"], rollback["updated_at"], catalog_id, rollback["applied_at"]),
                )
                if not cursor.rowcount:
                    raise RuntimeError("project open rollback was superseded")
                for image_id, source_horizontal, source_vertical, revision in rollback["transforms"]:
                    cursor = db.execute(
                        """UPDATE image_transforms SET source_flip_horizontal=?,source_flip_vertical=?,revision=?
                           WHERE image_id=? AND revision=?""",
                        (source_horizontal, source_vertical, revision, image_id, revision + 1),
                    )
                    if not cursor.rowcount:
                        raise RuntimeError("project transform rollback was superseded")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def source_image_metadata(self, source_id: str) -> dict[str, tuple[int, int, int, int]]:
        """Return the fingerprint needed to skip image decoding during a reopen."""
        with self._connect() as db:
            rows = db.execute("SELECT relative_path,size_bytes,mtime_ns,width,height FROM images WHERE source_id=?", (source_id,)).fetchall()
        return {
            str(row["relative_path"]): (int(row["size_bytes"]), int(row["mtime_ns"]), int(row["width"]), int(row["height"]))
            for row in rows
        }

    @staticmethod
    def _resize_binary_mask(raw: bytes | None, old_size: tuple[int, int], new_size: tuple[int, int]) -> tuple[bytes | None, np.ndarray | None]:
        if raw is None:
            return None, None
        image = WorkspaceStore._decode_png_mask(raw)
        assert image is not None
        if image.size != old_size:
            raise ValueError("workspace mask dimensions do not match source image")
        value = np.asarray(image.resize(new_size, Image.Resampling.NEAREST), dtype=np.uint8) > 0
        output = io.BytesIO()
        Image.fromarray(value.astype(np.uint8) * 255).save(output, format="PNG")
        return output.getvalue(), value.astype(np.uint8) * 255

    @staticmethod
    def _reset_image_history_db(db: sqlite3.Connection, image_id: str) -> None:
        group_ids = [str(row["group_id"]) for row in db.execute(
            "SELECT DISTINCT group_id FROM history_entries WHERE image_id=? AND group_id IS NOT NULL", (image_id,)
        )]
        for group_id in group_ids:
            db.execute("UPDATE history_entries SET group_id=NULL WHERE group_id=? AND image_id<>?", (group_id, image_id))
        db.execute("DELETE FROM history_entries WHERE image_id=?", (image_id,))
        db.execute("DELETE FROM history_cursors WHERE image_id=?", (image_id,))
        for group_id in group_ids:
            db.execute("DELETE FROM history_groups WHERE group_id=?", (group_id,))
        WorkspaceStore._prune_unreferenced_candidates(db, image_id)

    def _preserve_resized_workspace_db(self, db: sqlite3.Connection, image_id: str, old_size: tuple[int, int], new_size: tuple[int, int], revision: int) -> None:
        candidate_rows = db.execute("""SELECT candidates.candidate_id,candidates.enabled,candidates.role,candidates.forced,
            COALESCE(candidate_metadata.expand_px,0) AS expand_px FROM candidates
            LEFT JOIN candidate_metadata USING(image_id,candidate_id) WHERE candidates.image_id=? AND candidates.deleted=0""", (image_id,)).fetchall()
        manual = db.execute("SELECT * FROM manual_edits WHERE image_id=?", (image_id,)).fetchone()
        max_expand = int(np.ceil(np.hypot(new_size[0] - 1, new_size[1] - 1)))
        if manual is not None:
            try:
                removed = json.loads(str(manual["removed_candidate_ids"]))
            except (TypeError, ValueError, json.JSONDecodeError) as exc:
                raise ValueError("workspace removed candidates are invalid") from exc
            if not isinstance(removed, list) or any(not isinstance(candidate_id, str) for candidate_id in removed):
                raise ValueError("workspace removed candidates are invalid")
        else:
            removed = []
        candidate_ids = {str(row["candidate_id"]) for row in candidate_rows}
        removed_ids = set(removed) & candidate_ids
        apply_union: np.ndarray | None = None
        exclude_union: np.ndarray | None = None
        forced_exclude_union: np.ndarray | None = None
        for row in candidate_rows:
            stored = db.execute("SELECT mask_png FROM candidates WHERE image_id=? AND candidate_id=?", (image_id, row["candidate_id"])).fetchone()
            if stored is None:
                raise ValueError("workspace candidate is missing")
            raw, mask = self._resize_binary_mask(stored["mask_png"], old_size, new_size)
            assert raw is not None and mask is not None
            expand_px = min(int(row["expand_px"]), max_expand)
            db.execute("UPDATE candidates SET mask_png=? WHERE image_id=? AND candidate_id=?", (raw, image_id, row["candidate_id"]))
            db.execute("""INSERT INTO candidate_metadata(image_id,candidate_id,expand_px) VALUES(?,?,?)
                ON CONFLICT(image_id,candidate_id) DO UPDATE SET expand_px=excluded.expand_px""", (image_id, row["candidate_id"], expand_px))
            if manual is None or not row["enabled"] or row["candidate_id"] in removed_ids:
                continue
            expanded = expand_mask(mask, expand_px)
            if row["role"] == "apply":
                apply_union = union_mask(apply_union, expanded)
            else:
                exclude_union = union_mask(exclude_union, expanded)
                if row["forced"]:
                    forced_exclude_union = union_mask(forced_exclude_union, expanded)
        if manual is None:
            self._reset_image_history_db(db, image_id)
            return
        add_raw, add = self._resize_binary_mask(manual["add_png"], old_size, new_size)
        exclusion_raw, exclusion = self._resize_binary_mask(manual["exclusion_png"], old_size, new_size)
        erase_raw, erase = self._resize_binary_mask(manual["exclusion_erase_png"], old_size, new_size)
        effective = bool(np.any(compose_masks(
            (new_size[1], new_size[0]), [apply_union] if apply_union is not None else [], [exclude_union] if exclude_union is not None else [],
            add if manual["manual_enabled"] else None,
            exclusion if manual["exclusion_enabled"] else None,
            [forced_exclude_union] if forced_exclude_union is not None else [], bool(manual["exclusion_forced"]),
            erase if manual["exclusion_erase_enabled"] else None,
        )))
        db.execute("""UPDATE manual_edits SET add_png=?,exclusion_png=?,exclusion_erase_png=?,removed_candidate_ids=?,candidate_revision=?,has_effective_mask=?,updated_at=?
            WHERE image_id=?""", (add_raw, exclusion_raw, erase_raw, json.dumps(sorted(removed_ids)), revision, int(effective), time.time_ns(), image_id))
        self._reset_image_history_db(db, image_id)

    def acknowledge_source_mismatches(self, records: list[Any], revisions: dict[str, int] | None = None) -> set[str]:
        """Accept selected source metadata, clearing or resizing masks in one transaction."""
        selected = {str(record.image_id): record for record in records}
        if not selected:
            return set()
        clear_revisions = revisions or {}
        if set(clear_revisions) - set(selected):
            raise ValueError("workspace clear selection does not match source acknowledgement")
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                now = time.time_ns()
                resized: set[str] = set()
                for image_id, record in selected.items():
                    image = db.execute("SELECT width,height,candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
                    if image is None:
                        raise ValueError("workspace image is missing")
                    old_size = (int(image["width"]), int(image["height"]))
                    new_size = (int(record.width), int(record.height))
                    if image_id in clear_revisions:
                        db.execute("DELETE FROM candidates WHERE image_id=?", (image_id,))
                        db.execute("DELETE FROM candidate_metadata WHERE image_id=?", (image_id,))
                        db.execute("DELETE FROM manual_edits WHERE image_id=?", (image_id,))
                        self._reset_image_history_db(db, image_id)
                    elif old_size != new_size:
                        resized_revision = int(image["candidate_revision"]) + 1
                        self._preserve_resized_workspace_db(db, image_id, old_size, new_size, resized_revision)
                        resized.add(image_id)
                    if image_id in clear_revisions or old_size != new_size:
                        db.execute("UPDATE images SET manual_revision=manual_revision+1 WHERE image_id=?", (image_id,))
                    if image_id in clear_revisions:
                        db.execute("""UPDATE images SET size_bytes=?,mtime_ns=?,width=?,height=?,source_blocked=0,
                            candidate_revision=?,updated_at=? WHERE image_id=?""", (record.size_bytes, record.mtime_ns, record.width, record.height, clear_revisions[image_id], now, image_id))
                    elif old_size != new_size:
                        db.execute("""UPDATE images SET size_bytes=?,mtime_ns=?,width=?,height=?,source_blocked=0,
                            candidate_revision=?,updated_at=? WHERE image_id=?""", (record.size_bytes, record.mtime_ns, record.width, record.height, resized_revision, now, image_id))
                    else:
                        db.execute("""UPDATE images SET size_bytes=?,mtime_ns=?,width=?,height=?,source_blocked=0,updated_at=?
                            WHERE image_id=?""", (record.size_bytes, record.mtime_ns, record.width, record.height, now, image_id))
                db.execute("COMMIT")
                return resized
            except Exception:
                db.execute("ROLLBACK")
                raise

    def delete_images(self, image_ids: list[str]) -> None:
        """Permanently remove explicitly discarded image workspaces."""
        if not image_ids:
            return
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                for chunk in _chunks(db, image_ids):
                    db.execute(f"DELETE FROM images WHERE image_id IN ({','.join('?' for _ in chunk)})", chunk)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    @staticmethod
    def _source_delete_operation_row(row: sqlite3.Row | None) -> dict[str, Any] | None:
        if row is None:
            return None
        try:
            requested = json.loads(str(row["requested_image_ids"]))
            items = json.loads(str(row["items_json"]))
            result = json.loads(str(row["result_json"])) if row["result_json"] is not None else None
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError("source delete operation is invalid") from exc
        if not isinstance(requested, list) or not isinstance(items, list) or (result is not None and not isinstance(result, dict)):
            raise ValueError("source delete operation is invalid")
        return {"state": str(row["state"]), "catalogId": row["catalog_id"], "workspaceId": row["workspace_id"],
                "catalogGeneration": int(row["catalog_generation"]), "requestedImageIds": requested, "items": items,
                "result": result, "createdAt": int(row["created_at"]), "updatedAt": int(row["updated_at"])}

    @classmethod
    def _migrate_source_delete_operations(cls, db: sqlite3.Connection) -> None:
        """Move receipts written by the pre-table build once, without rewriting history."""
        row = db.execute("SELECT value FROM meta WHERE key='source_delete_operations'").fetchone()
        if row is None:
            return
        try:
            legacy = json.loads(str(row["value"]))
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError("source delete operations are invalid") from exc
        if not isinstance(legacy, dict):
            raise ValueError("source delete operations are invalid")
        for token, operation in legacy.items():
            if not isinstance(token, str) or not isinstance(operation, dict):
                continue
            db.execute("""INSERT OR IGNORE INTO source_delete_operations(
                token,state,catalog_id,workspace_id,catalog_generation,requested_image_ids,items_json,result_json,created_at,updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?)""", (
                token, str(operation.get("state", "prepared")), operation.get("catalogId"), operation.get("workspaceId"),
                int(operation.get("catalogGeneration", 0)), json.dumps(operation.get("requestedImageIds", []), ensure_ascii=False),
                json.dumps(operation.get("items", []), ensure_ascii=False),
                None if operation.get("result") is None else json.dumps(operation["result"], ensure_ascii=False),
                int(operation.get("createdAt", time.time_ns())), int(operation.get("updatedAt", time.time_ns())),
            ))
        db.execute("DELETE FROM meta WHERE key='source_delete_operations'")

    def prepare_source_delete(self, token: str, catalog_id: str | None, workspace_id: str | None,
                              catalog_generation: int, requested_image_ids: list[str], items: list[dict[str, Any]],
                              prepare_failures: list[dict[str, Any]]) -> dict[str, Any]:
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                existing = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if existing is not None:
                    db.execute("COMMIT")
                    return existing
                # A newly prepared deletion proves that every overlapping
                # source still exists and matches its fingerprint. Replace an
                # older prepared receipt for the same live catalog rather than
                # accumulating abandoned confirmations indefinitely. Never
                # replace renaming or committed receipts.
                previous = db.execute("""SELECT token,state,requested_image_ids FROM source_delete_operations
                    WHERE state IN ('prepared','claimed') AND catalog_id IS ? AND workspace_id IS ?""", (catalog_id, workspace_id)).fetchall()
                requested_set = set(requested_image_ids)
                for row in previous:
                    try: previous_ids = set(json.loads(str(row["requested_image_ids"])))
                    except (TypeError, ValueError, json.JSONDecodeError): continue
                    if requested_set & previous_ids:
                        if str(row["state"]) == "claimed":
                            raise ValueError("source delete operation is already claimed")
                        db.execute("DELETE FROM source_delete_operations WHERE token=?", (str(row["token"]),))
                now = time.time_ns()
                db.execute("""INSERT INTO source_delete_operations(
                    token,state,catalog_id,workspace_id,catalog_generation,requested_image_ids,items_json,result_json,created_at,updated_at
                ) VALUES(?,?,?,?,?,?,?,?,?,?)""", (
                    token, "prepared", catalog_id, workspace_id, catalog_generation,
                    json.dumps(requested_image_ids, ensure_ascii=False), json.dumps(items, ensure_ascii=False),
                    json.dumps({"failed": prepare_failures, "prepareFailures": prepare_failures}, ensure_ascii=False), now, now,
                ))
                db.execute("COMMIT")
                return {"state": "prepared", "catalogId": catalog_id, "workspaceId": workspace_id,
                        "catalogGeneration": catalog_generation, "requestedImageIds": requested_image_ids, "items": items,
                        "result": {"failed": prepare_failures, "prepareFailures": prepare_failures},
                        "createdAt": now, "updatedAt": now}
            except Exception:
                db.execute("ROLLBACK")
                raise

    def source_delete_operation(self, token: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as db:
            return self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())

    def commit_source_delete(self, token: str, image_ids: list[str], result: dict[str, Any]) -> None:
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                operation = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if operation is None:
                    raise ValueError("source delete operation is missing")
                if operation["state"] not in {"claimed", "renaming"}:
                    raise ValueError("source delete operation is not prepared")
                for chunk in _chunks(db, image_ids):
                    db.execute(f"DELETE FROM images WHERE image_id IN ({','.join('?' for _ in chunk)})", chunk)
                db.execute("UPDATE source_delete_operations SET state=?,result_json=?,updated_at=? WHERE token=?", (
                    str(result.get("state", "workspace_committed")), json.dumps(result, ensure_ascii=False), time.time_ns(), token,
                ))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def update_source_delete_operation(self, token: str, state: str, result: dict[str, Any], *, expected_states: set[str] | None = None) -> None:
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                operation = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if operation is None:
                    raise ValueError("source delete operation is missing")
                if expected_states is not None and operation["state"] not in expected_states:
                    raise ValueError("source delete operation state changed")
                db.execute("UPDATE source_delete_operations SET state=?,result_json=?,updated_at=? WHERE token=?", (
                    state, json.dumps(result, ensure_ascii=False), time.time_ns(), token,
                ))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def claim_source_delete(self, token: str) -> dict[str, Any]:
        """CAS ownership immediately before a client can remove its source file."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                operation = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if operation is None:
                    raise ValueError("source delete operation is missing")
                if operation["state"] != "prepared":
                    raise ValueError("source delete operation is already claimed")
                result = dict(operation.get("result") or {})
                db.execute("UPDATE source_delete_operations SET state='claimed',result_json=?,updated_at=? WHERE token=? AND state='prepared'", (
                    json.dumps(result, ensure_ascii=False), time.time_ns(), token,
                ))
                if db.total_changes != 1:
                    raise ValueError("source delete operation state changed")
                db.execute("COMMIT")
                operation["state"] = "claimed"; return operation
            except Exception:
                db.execute("ROLLBACK")
                raise

    def release_source_delete_claim(self, token: str) -> dict[str, Any]:
        """Return an untouched client claim to prepared for an explicit retry."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                operation = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if operation is None:
                    raise ValueError("source delete operation is missing")
                if operation["state"] != "claimed":
                    raise ValueError("source delete operation is not claimed")
                result = dict(operation.get("result") or {})
                db.execute("UPDATE source_delete_operations SET state='prepared',result_json=?,updated_at=? WHERE token=? AND state='claimed'", (
                    json.dumps(result, ensure_ascii=False), time.time_ns(), token,
                ))
                if db.total_changes != 1:
                    raise ValueError("source delete operation state changed")
                db.execute("COMMIT")
                operation["state"] = "prepared"; return operation
            except Exception:
                db.execute("ROLLBACK")
                raise

    def acknowledge_source_delete(self, token: str) -> bool:
        """Discard only a terminal receipt the browser has already received."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                operation = self._source_delete_operation_row(db.execute("SELECT * FROM source_delete_operations WHERE token=?", (token,)).fetchone())
                if operation is None:
                    db.execute("COMMIT")
                    return False
                if operation.get("state") not in {"committed", "cancelled"}:
                    raise ValueError("source delete operation is not terminal")
                db.execute("DELETE FROM source_delete_operations WHERE token=?", (token,))
                db.execute("COMMIT")
                return True
            except Exception:
                db.execute("ROLLBACK")
                raise

    def pending_source_delete_cleanups(self) -> list[tuple[str, list[str]]]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT token,result_json FROM source_delete_operations WHERE state IN ('workspace_committed','cleanup_pending')").fetchall()
            result: list[tuple[str, list[str]]] = []
            for row in rows:
                try:
                    details = json.loads(str(row["result_json"] or "{}"))
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
                result.append((str(row["token"]), [str(path) for path in details.get("quarantinePaths", [])]))
            return result

    def pending_source_delete_renames(self) -> list[tuple[str, list[dict[str, Any]]]]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT token,result_json FROM source_delete_operations WHERE state IN ('renaming','restore_conflict')").fetchall()
            result: list[tuple[str, list[dict[str, Any]]]] = []
            for row in rows:
                try:
                    details = json.loads(str(row["result_json"] or "{}"))
                    plans = details.get("plannedQuarantines", [])
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
                if isinstance(plans, list): result.append((str(row["token"]), [plan for plan in plans if isinstance(plan, dict)]))
            return result

    def clear_image_workspaces(self, revisions: dict[str, int], *, history_group: str | None = None) -> None:
        """Clear a selection in one durable transaction and one undo group."""
        if not revisions:
            return
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                self._clear_image_workspaces_db(db, revisions, history_group=history_group)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def _clear_image_workspaces_db(self, db: sqlite3.Connection, revisions: dict[str, int], *, history_group: str | None = None) -> None:
        """Clear active masks using the caller's open transaction."""
        group_id = history_group
        if group_id is None and len(revisions) > 1:
            group_id = uuid.uuid4().hex
            db.execute("INSERT INTO history_groups(group_id,status,created_at) VALUES(?,?,?)", (group_id, "committed", time.time_ns()))
        for image_id, revision in revisions.items():
            before = self._history_state_db(db, image_id)
            # Keep immutable candidate PNGs for the undo journal. A clear
            # only makes the generation inactive; explicit image deletion
            # still cascades all of it.
            db.execute("UPDATE candidates SET deleted=1 WHERE image_id=?", (image_id,))
            db.execute("DELETE FROM manual_edits WHERE image_id=?", (image_id,))
            db.execute("UPDATE images SET candidate_revision=?,manual_revision=manual_revision+1,updated_at=? WHERE image_id=?", (revision, time.time_ns(), image_id))
            self._record_history_db(db, image_id, before, self._history_state_db(db, image_id), group_id=group_id)

    def delete_catalog_images(self, catalog_id: str) -> None:
        """Drop every image in a catalog that is about to be discarded."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                db.execute("DELETE FROM images WHERE catalog_id=?", (catalog_id,))
                db.execute("DELETE FROM meta WHERE key=?", (f"catalog_order:{catalog_id}",))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def image_state(self, image_id: str) -> tuple[bool, bool]:
        with self._connect() as db:
            row = db.execute("SELECT hidden,reviewed FROM images WHERE image_id=?", (image_id,)).fetchone()
            return (bool(row["hidden"]), bool(row["reviewed"])) if row else (False, False)

    def has_image(self, image_id: str) -> bool:
        with self._connect() as db:
            return db.execute("SELECT 1 FROM images WHERE image_id=?", (image_id,)).fetchone() is not None

    def set_image_flags(self, image_id: str, *, hidden: bool | None = None, reviewed: bool | None = None) -> None:
        updates: list[str] = []; values: list[Any] = []
        if hidden is not None: updates.append("hidden=?"); values.append(int(hidden))
        if reviewed is not None: updates.append("reviewed=?"); values.append(int(reviewed))
        if not updates: return
        values.extend([time.time_ns(), image_id])
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                before = self._history_state_db(db, image_id)
                db.execute(f"UPDATE images SET {','.join(updates)},updated_at=? WHERE image_id=?", values)
                self._record_history_db(db, image_id, before, self._history_state_db(db, image_id))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def set_image_flags_bulk(self, image_ids: list[str], *, hidden: bool | None = None, reviewed: bool | None = None) -> None:
        """Apply one catalogue flag change as one durable undo operation."""
        updates: list[str] = []
        values: list[Any] = []
        if hidden is not None:
            updates.append("hidden=?"); values.append(int(hidden))
        if reviewed is not None:
            updates.append("reviewed=?"); values.append(int(reviewed))
        if not updates or not image_ids:
            return
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                changed_ids: list[str] = []
                for image_id in image_ids:
                    row = db.execute("SELECT hidden,reviewed FROM images WHERE image_id=?", (image_id,)).fetchone()
                    if row is None:
                        continue
                    if ((hidden is not None and bool(row["hidden"]) != hidden)
                            or (reviewed is not None and bool(row["reviewed"]) != reviewed)):
                        changed_ids.append(image_id)
                if not changed_ids:
                    db.execute("COMMIT")
                    return
                group_id = uuid.uuid4().hex
                db.execute("INSERT INTO history_groups(group_id,status,created_at) VALUES(?,?,?)", (group_id, "committed", time.time_ns()))
                for image_id in changed_ids:
                    before = self._history_state_db(db, image_id)
                    db.execute(f"UPDATE images SET {','.join(updates)},updated_at=? WHERE image_id=?", [*values, time.time_ns(), image_id])
                    self._record_history_db(db, image_id, before, self._history_state_db(db, image_id), group_id=group_id)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def restore_browser_source_metadata(self, image_id: str, source: dict[str, Any]) -> None:
        """Refresh a rolled-back browser file's timestamp without changing edits."""
        with self._lock, self._connect() as db:
            updated = db.execute("""UPDATE images SET mtime_ns=?,size_bytes=?,updated_at=?
                WHERE image_id=? AND catalog_id=? AND source_id=? AND relative_path=?
                AND source_id IN (SELECT source_id FROM project_sources WHERE kind IN ('browser-files','browser-directory'))
                AND ((ROUND(mtime_ns / 1000000.0)=? AND size_bytes=?)
                    OR (ROUND(mtime_ns / 1000000.0)=? AND size_bytes=?))""", (
                source["sourceMtimeMs"] * 1_000_000, source["sourceSizeBytes"], time.time_ns(),
                image_id, source["workspaceId"], source["sourceId"], source["relativePath"],
                source["originalMtimeMs"], source["originalSizeBytes"], source["sourceMtimeMs"], source["sourceSizeBytes"],
            ))
            if updated.rowcount != 1:
                raise ValueError("browser source changed before restoration")

    def commit_save(self, image_id: str, *, mtime_ns: int | None = None, size_bytes: int | None = None,
                    relative_path: str | None = None,
                    clear_edited_filename: bool = False,
                    native_source_old_path: Path | None = None, native_source_new_path: Path | None = None,
                    native_source_flip_horizontal: bool = False, native_source_flip_vertical: bool = False,
                    candidate_revision: int | None = None,
                    clear_workspace: bool, delete_image: bool = False,
                    source_flip_horizontal: bool | None = None, source_flip_vertical: bool | None = None,
                    save_receipt: dict[str, Any] | None = None) -> dict[str, str]:
        """Commit one completed save before its in-memory review state is published."""
        if not delete_image and mtime_ns is None and size_bytes is None and candidate_revision is None and not clear_workspace and save_receipt is None and not clear_edited_filename:
            return {}
        if (native_source_old_path is None) != (native_source_new_path is None):
            raise ValueError("native source paths must be paired")
        changed: dict[str, str] = {}
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if delete_image:
                    db.execute("DELETE FROM images WHERE image_id=?", (image_id,))
                elif mtime_ns is not None and size_bytes is not None:
                    if native_source_old_path is not None and native_source_new_path is not None:
                        changed = self._native_save_updates_db(
                            db, native_source_old_path, native_source_new_path,
                            mtime_ns=mtime_ns, size_bytes=size_bytes, target_image_id=image_id,
                            source_flip_horizontal=native_source_flip_horizontal, source_flip_vertical=native_source_flip_vertical,
                        )
                    else:
                        fields = ["mtime_ns=?", "size_bytes=?", "updated_at=?"]
                        values: list[Any] = [mtime_ns, size_bytes, time.time_ns()]
                        if relative_path is not None:
                            fields.append("relative_path=?"); values.append(relative_path)
                        if clear_edited_filename:
                            fields.append("edited_filename=NULL")
                        db.execute(f"UPDATE images SET {','.join(fields)} WHERE image_id=?", [*values, image_id])
                elif clear_edited_filename:
                    db.execute("UPDATE images SET edited_filename=NULL,updated_at=? WHERE image_id=?", (time.time_ns(), image_id))
                if candidate_revision is not None and not delete_image:
                    db.execute("UPDATE images SET candidate_revision=?,updated_at=? WHERE image_id=?", (candidate_revision, time.time_ns(), image_id))
                if source_flip_horizontal is not None and source_flip_vertical is not None and not delete_image:
                    db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
                        SELECT image_id,0,0,?,?,1 FROM images WHERE image_id=? ON CONFLICT(image_id) DO UPDATE SET
                        source_flip_horizontal=excluded.source_flip_horizontal,source_flip_vertical=excluded.source_flip_vertical,revision=image_transforms.revision+1""",
                        (int(source_flip_horizontal), int(source_flip_vertical), image_id))
                if clear_workspace and not delete_image:
                    db.execute("DELETE FROM candidates WHERE image_id=?", (image_id,))
                    db.execute("DELETE FROM manual_edits WHERE image_id=?", (image_id,))
                    db.execute("UPDATE images SET manual_revision=manual_revision+1 WHERE image_id=?", (image_id,))
                if save_receipt is not None:
                    token = save_receipt.get("token")
                    if not isinstance(token, str) or not token:
                        raise ValueError("save receipt token is invalid")
                    db.execute("INSERT INTO browser_save_receipts(token,receipt_json,created_at) VALUES(?,?,?) ON CONFLICT(token) DO NOTHING",
                        (token, json.dumps(save_receipt, ensure_ascii=False, separators=(',', ':')), time.time_ns()))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return changed

    def commit_numbered_saves(self, saves) -> dict[str, tuple[str, Any]]:
        """Remap a complete filename rotation from its original catalogue snapshot."""
        native = {old.path.resolve(): new for old, new, _receipt in saves if old.source_kind == "filesystem"}
        selected = {old.image_id: new for old, new, _receipt in saves}
        changes = {}
        now = time.time_ns()
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                roots = {}
                source_ids = {}
                for source in db.execute("SELECT source_id,native_path FROM project_sources WHERE kind='native-folder'"):
                    roots.setdefault(Path(source["native_path"]).resolve(), []).append(str(source["source_id"]))
                # Look up only affected aliases through the existing indexed
                # source/relative-path keys; other projects' images stay on disk.
                for old_path, owner in native.items():
                    for root in old_path.parents:
                        for source_id in roots.get(root, []):
                            old_relative = old_path.relative_to(root).as_posix()
                            for row in db.execute("SELECT image_id FROM images WHERE source_id=? AND relative_path=? COLLATE NOCASE", (source_id, old_relative)):
                                image_id = str(row["image_id"])
                                changes[image_id] = (owner.path.relative_to(root).as_posix(), owner)
                                source_ids[image_id] = source_id
                for old, owner, _receipt in saves:
                    if old.source_kind == "filesystem":
                        continue
                    row = db.execute("SELECT source_id FROM images WHERE image_id=?", (old.image_id,)).fetchone()
                    if row is not None:
                        changes[old.image_id] = (owner.relative_path, owner)
                        source_ids[old.image_id] = str(row["source_id"])
                if not set(selected).issubset(changes):
                    raise ValueError("numbered source image is missing")
                final_keys = set()
                for image_id, (relative, _owner) in changes.items():
                    source_id = source_ids[image_id]
                    key = (source_id, relative.casefold())
                    if key in final_keys:
                        raise ValueError("numbered path conflicts with a catalogue image")
                    final_keys.add(key)
                    if any(str(row["image_id"]) not in changes for row in db.execute(
                        "SELECT image_id FROM images WHERE source_id=? AND relative_path=? COLLATE NOCASE", (source_id, relative))):
                        raise ValueError("numbered path conflicts with a catalogue image")
                # The PK includes relative_path. Vacate its slots inside the
                # transaction before applying a swap's final keys.
                prefix = f".mozarie-remap-{uuid.uuid4().hex}/"
                db.executemany("UPDATE images SET relative_path=? WHERE image_id=?",
                               [(prefix + image_id, image_id) for image_id in changes])
                for image_id, (relative, owner) in changes.items():
                    db.execute("""UPDATE images SET relative_path=?,mtime_ns=?,size_bytes=?,updated_at=?,
                        edited_filename=CASE WHEN ? THEN NULL ELSE edited_filename END WHERE image_id=?""",
                        (relative, owner.mtime_ns, owner.size_bytes, now, image_id in selected, image_id))
                    db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
                        SELECT image_id,?,?,?,?,1 FROM images WHERE image_id=? ON CONFLICT(image_id) DO UPDATE SET
                        source_flip_horizontal=excluded.source_flip_horizontal,source_flip_vertical=excluded.source_flip_vertical,
                        revision=image_transforms.revision+1""", (int(owner.flip_horizontal) if image_id in selected else 0, int(owner.flip_vertical) if image_id in selected else 0, int(owner.flip_horizontal), int(owner.flip_vertical), image_id))
                for _old, _new, receipt in saves:
                    db.execute("INSERT INTO browser_save_receipts(token,receipt_json,created_at) VALUES(?,?,?)",
                               (receipt["token"], json.dumps(receipt, ensure_ascii=False), now))
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise
        return changes

    def browser_save_receipt(self, token: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as db:
            row = db.execute("SELECT receipt_json FROM browser_save_receipts WHERE token=?", (token,)).fetchone()
        if row is None:
            return None
        try:
            receipt = json.loads(str(row["receipt_json"]))
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
        return dict(receipt) if isinstance(receipt, dict) else None

    def apply_save_receipts(self) -> list[dict[str, Any]]:
        """Return only short-lived background apply receipts awaiting cleanup."""
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT receipt_json FROM browser_save_receipts").fetchall()
        receipts: list[dict[str, Any]] = []
        for row in rows:
            try:
                receipt = json.loads(str(row["receipt_json"]))
            except (TypeError, ValueError, json.JSONDecodeError):
                continue
            if isinstance(receipt, dict) and receipt.get("kind") == "apply" and isinstance(receipt.get("token"), str):
                receipts.append(receipt)
        return receipts

    def acknowledge_browser_save_receipt(self, token: str) -> bool:
        with self._lock, self._connect() as db:
            result = db.execute("DELETE FROM browser_save_receipts WHERE token=?", (token,))
            return result.rowcount > 0

    def image_transform(self, image_id: str) -> dict[str, Any]:
        with self._connect() as db:
            row = db.execute("SELECT * FROM image_transforms WHERE image_id=?", (image_id,)).fetchone()
        if row is None:
            return {"flipHorizontal": False, "flipVertical": False, "sourceFlipHorizontal": False, "sourceFlipVertical": False, "transformRevision": 0}
        return {"flipHorizontal": bool(row["flip_horizontal"]), "flipVertical": bool(row["flip_vertical"]),
                "sourceFlipHorizontal": bool(row["source_flip_horizontal"]), "sourceFlipVertical": bool(row["source_flip_vertical"]),
                "transformRevision": int(row["revision"])}

    def set_image_transform(self, image_id: str, flip_horizontal: bool, flip_vertical: bool) -> dict[str, Any]:
        if not isinstance(flip_horizontal, bool) or not isinstance(flip_vertical, bool):
            raise ValueError("invalid image transform")
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                before = self._history_state_db(db, image_id)
                current = db.execute("SELECT * FROM image_transforms WHERE image_id=?", (image_id,)).fetchone()
                source_h = bool(current["source_flip_horizontal"]) if current else False
                source_v = bool(current["source_flip_vertical"]) if current else False
                revision = (int(current["revision"]) + 1) if current else 1
                db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
                    VALUES(?,?,?,?,?,?) ON CONFLICT(image_id) DO UPDATE SET flip_horizontal=excluded.flip_horizontal,
                    flip_vertical=excluded.flip_vertical,revision=excluded.revision""",
                    (image_id, int(flip_horizontal), int(flip_vertical), int(source_h), int(source_v), revision))
                after = self._history_state_db(db, image_id)
                self._record_history_db(db, image_id, before, after)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.image_transform(image_id)

    @staticmethod
    def _update_manual_candidate_state(db: sqlite3.Connection, image_id: str, revision: int, candidate_ids: set[str], effective: bool) -> None:
        row = db.execute("SELECT removed_candidate_ids FROM manual_edits WHERE image_id=?", (image_id,)).fetchone()
        if row is None:
            db.execute("""INSERT INTO manual_edits(image_id,removed_candidate_ids,candidate_revision,has_effective_mask,updated_at)
                VALUES(?,?,?,?,?)""", (image_id, "[]", revision, int(effective), time.time_ns()))
            return
        try:
            removed = json.loads(row["removed_candidate_ids"])
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError("workspace removed candidates are invalid") from exc
        if not isinstance(removed, list) or any(not isinstance(item, str) for item in removed):
            raise ValueError("workspace removed candidates are invalid")
        db.execute("""UPDATE manual_edits SET removed_candidate_ids=?,candidate_revision=?,has_effective_mask=?,updated_at=?
            WHERE image_id=?""", (json.dumps(sorted(set(removed) & candidate_ids)), revision, int(effective), time.time_ns(), image_id))

    def commit_candidate_state(self, image_id: str, revision: int, candidates: list[Any], effective: bool, *, replace: bool,
                               history_group: str | None = None, expected_revision: int | None = None) -> None:
        """Atomically store one complete candidate/manual revision before publication."""
        self.prepare_candidate_state(
            image_id, revision, candidates, effective, replace=replace, history_group=history_group,
            expected_revision=expected_revision,
        ).commit()

    def _write_candidate_state_db(self, db: sqlite3.Connection, image_id: str, revision: int, candidates: list[Any], effective: bool,
                                  *, replace: bool, history_group: str | None = None, expected_revision: int | None = None,
                                  require_candidate_masks: bool = False, manual_flags: dict[str, bool] | None = None,
                                  manual_revision: int | None = None, record_history: bool = True) -> None:
        if expected_revision is not None:
            current = db.execute("SELECT candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
            if current is None or int(current["candidate_revision"]) != expected_revision:
                raise ValueError("workspace candidate revision changed")
        before = self._history_state_db(db, image_id)
        db.execute("UPDATE images SET candidate_revision=?, updated_at=? WHERE image_id=?", (revision, time.time_ns(), image_id))
        if replace:
            db.execute("UPDATE candidates SET deleted=1 WHERE image_id=?", (image_id,))
            for candidate in candidates:
                row = db.execute("SELECT mask_png FROM candidates WHERE image_id=? AND candidate_id=?", (image_id, candidate.candidate_id)).fetchone()
                if row is None:
                    try:
                        with candidate.mask_path.open("rb") as handle: mask = handle.read()
                    except OSError:
                        if require_candidate_masks:
                            raise
                        continue
                    self._require_png_mask(mask)
                    db.execute("""INSERT INTO candidates(image_id,candidate_id,label_token,confidence,mask_png,enabled,color,source,origin,refinement,role,forced,deleted)
                        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)""", (image_id,candidate.candidate_id,candidate.label_token,candidate.confidence,mask,int(candidate.enabled),candidate.color,candidate.source,candidate.origin,candidate.refinement,candidate.role.value,int(candidate.forced)))
                else:
                    db.execute("""UPDATE candidates SET label_token=?,confidence=?,enabled=?,color=?,source=?,origin=?,refinement=?,role=?,forced=?,deleted=0
                        WHERE image_id=? AND candidate_id=?""", (candidate.label_token,candidate.confidence,int(candidate.enabled),candidate.color,candidate.source,candidate.origin,candidate.refinement,candidate.role.value,int(candidate.forced),image_id,candidate.candidate_id))
                db.execute("""INSERT INTO candidate_metadata(image_id,candidate_id,expand_px) VALUES(?,?,?)
                    ON CONFLICT(image_id,candidate_id) DO UPDATE SET expand_px=excluded.expand_px""",
                           (image_id, candidate.candidate_id, int(candidate.expand_px)))
        else:
            for candidate in candidates:
                db.execute("UPDATE candidates SET enabled=?,color=?,role=?,forced=? WHERE image_id=? AND candidate_id=?", (int(candidate.enabled), candidate.color, candidate.role.value, int(candidate.forced), image_id, candidate.candidate_id))
                db.execute("""INSERT INTO candidate_metadata(image_id,candidate_id,expand_px) VALUES(?,?,?)
                    ON CONFLICT(image_id,candidate_id) DO UPDATE SET expand_px=excluded.expand_px""",
                           (image_id, candidate.candidate_id, int(candidate.expand_px)))
        self._update_manual_candidate_state(db, image_id, revision, {candidate.candidate_id for candidate in candidates}, effective)
        if manual_flags:
            columns = {"manualEnabled": "manual_enabled", "manualExclusionEnabled": "exclusion_enabled",
                       "manualExclusionEraseEnabled": "exclusion_erase_enabled"}
            assignments = ",".join(f"{columns[key]}=?" for key in manual_flags)
            db.execute(f"UPDATE manual_edits SET {assignments} WHERE image_id=?", (*map(int, manual_flags.values()), image_id))
            db.execute("UPDATE images SET manual_revision=? WHERE image_id=?", (manual_revision, image_id))
        if record_history:
            self._record_history_db(db, image_id, before, self._history_state_db(db, image_id), group_id=history_group)

    def commit_candidate_role_state(self, image_id: str, revision: int, candidates: list[Any], effective: bool,
                                    manual_flags: dict[str, bool], expected_manual_revision: int) -> int:
        """A role toggle changes candidate and manual metadata in one history step."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                manual_revision = self._manual_revision_db(db, image_id, expected_manual_revision) + 1
                if db.execute("SELECT 1 FROM manual_edits WHERE image_id=?", (image_id,)).fetchone() is None:
                    raise ClientError("手描きの編集内容が変更されました。", "manual_revision_conflict")
                self._write_candidate_state_db(db, image_id, revision, candidates, effective, replace=False,
                                               manual_flags=manual_flags, manual_revision=manual_revision)
                db.execute("COMMIT")
                return manual_revision
            except Exception:
                db.execute("ROLLBACK")
                raise

    def commit_candidate_states(self, states: list[tuple[str, int, list[Any], bool, bool]], *, history_group: str | None = None) -> None:
        """Commit a complete multi-image candidate operation in one SQLite transaction."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                for image_id, revision, candidates, effective, replace in states:
                    self._write_candidate_state_db(db, image_id, revision, candidates, effective,
                                                   replace=replace, history_group=history_group,
                                                   require_candidate_masks=True)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    def prepare_detection_states(self, states: list[tuple[str, int, int, list[Any], bool]], *, history_group: str | None) -> _PendingWorkspaceCommit:
        """Stage one detection run for a state publisher to commit or roll back."""
        with self._lock:
            db = self._connect()
            db.execute("BEGIN IMMEDIATE")
            try:
                for image_id, expected_revision, revision, candidates, effective in states:
                    self._write_candidate_state_db(
                        db, image_id, revision, candidates, effective,
                        replace=True, history_group=history_group,
                        expected_revision=expected_revision,
                        require_candidate_masks=True,
                    )
                if history_group:
                    db.execute("UPDATE history_groups SET status='committed' WHERE group_id=? AND status='building'", (history_group,))
                return _PendingWorkspaceCommit(db)
            except Exception:
                db.execute("ROLLBACK")
                db.close()
                raise

    def prepare_candidate_state(self, image_id: str, revision: int, candidates: list[Any], effective: bool, *, replace: bool,
                                history_group: str | None = None, expected_revision: int | None = None) -> _PendingWorkspaceCommit:
        """Write a candidate revision but leave COMMIT to the state publisher."""
        with self._lock:
            db = self._connect()
            db.execute("BEGIN IMMEDIATE")
            try:
                self._write_candidate_state_db(db, image_id, revision, candidates, effective, replace=replace,
                                               history_group=history_group, expected_revision=expected_revision)
                return _PendingWorkspaceCommit(db)
            except Exception:
                db.execute("ROLLBACK")
                db.close()
                raise

    def hydrate_candidates(self, image_id: str, directory: Path, candidate_factory: Any) -> tuple[int, list[Any]]:
        with self._connect() as db:
            image = db.execute("SELECT candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
            rows = db.execute("""SELECT candidates.candidate_id,label_token,confidence,enabled,color,source,origin,refinement,role,forced,
                COALESCE(candidate_metadata.expand_px,0) AS expand_px,length(mask_png) AS mask_size,substr(mask_png,1,24) AS mask_header
                FROM candidates LEFT JOIN candidate_metadata USING(image_id,candidate_id)
                WHERE candidates.image_id=? AND deleted=0""", (image_id,)).fetchall()
        if not image: return 0, []
        if not rows: return int(image["candidate_revision"]), []
        for row in rows: self._require_candidate_png_header(row["mask_size"], row["mask_header"])
        candidates = [candidate_factory(self._candidate_row(row), directory / f"{row['candidate_id']}.png") for row in rows]
        return int(image["candidate_revision"]), candidates

    def hydrate_candidates_bulk(self, image_ids: list[str], cache_dir: Path, candidate_factory: Any) -> dict[str, tuple[int, list[Any]]]:
        """Load a catalogue in a few queries instead of one query per image."""
        if not image_ids:
            return {}
        images: dict[str, int] = {}
        candidates: dict[str, list[Any]] = {}
        with self._connect() as db:
            for chunk in _chunks(db, image_ids):
                placeholders = ",".join("?" for _ in chunk)
                for row in db.execute(f"SELECT image_id,candidate_revision FROM images WHERE image_id IN ({placeholders})", chunk):
                    images[str(row["image_id"])] = int(row["candidate_revision"])
                for row in db.execute(f"""SELECT candidates.image_id,candidates.candidate_id,label_token,confidence,enabled,color,source,origin,refinement,role,forced,
                    COALESCE(candidate_metadata.expand_px,0) AS expand_px,length(mask_png) AS mask_size,substr(mask_png,1,24) AS mask_header
                    FROM candidates LEFT JOIN candidate_metadata USING(image_id,candidate_id)
                    WHERE candidates.image_id IN ({placeholders}) AND deleted=0""", chunk):
                    self._require_candidate_png_header(row["mask_size"], row["mask_header"])
                    image_id = str(row["image_id"])
                    candidates.setdefault(image_id, []).append(candidate_factory(self._candidate_row(row), cache_dir / image_id / f"{row['candidate_id']}.png"))
        return {image_id: (revision, candidates.get(image_id, [])) for image_id, revision in images.items()}

    def candidate_revisions(self, image_ids: list[str]) -> dict[str, int]:
        """Read the durable candidate revision without loading candidate BLOBs."""
        if not image_ids:
            return {}
        result: dict[str, int] = {}
        with self._connect() as db:
            for chunk in _chunks(db, image_ids):
                placeholders = ",".join("?" for _ in chunk)
                for row in db.execute(
                    f"SELECT image_id,candidate_revision FROM images WHERE image_id IN ({placeholders})",
                    chunk,
                ):
                    result[str(row["image_id"])] = int(row["candidate_revision"])
        return result

    def manual_revisions(self, image_ids: list[str]) -> dict[str, int]:
        """Read edit versions without loading mask BLOBs."""
        revisions = {}
        with self._connect() as db:
            for chunk in _chunks(db, image_ids):
                rows = db.execute(f"SELECT image_id,manual_revision FROM images WHERE image_id IN ({','.join('?' for _ in chunk)})", chunk)
                revisions.update({str(row["image_id"]): int(row["manual_revision"]) for row in rows})
        return revisions

    def valid_candidate_ids(self, image_id: str) -> set[str]:
        with self._connect() as db:
            rows = db.execute("""SELECT candidate_id FROM candidates
                WHERE image_id=? AND deleted=0 AND length(mask_png)>=8
                  AND substr(mask_png,1,8)=?""", (image_id, b"\x89PNG\r\n\x1a\n")).fetchall()
        return {str(row["candidate_id"]) for row in rows}

    def candidate_png(self, image_id: str, candidate_id: str) -> bytes | None:
        with self._connect() as db:
            row = db.execute("SELECT mask_png FROM candidates WHERE image_id=? AND candidate_id=? AND deleted=0", (image_id, candidate_id)).fetchone()
        raw = row["mask_png"] if row else None
        return raw if isinstance(raw, bytes) and raw.startswith(b"\x89PNG\r\n\x1a\n") else None

    @staticmethod
    def _require_candidate_png_header(mask_size: Any, header: Any) -> None:
        """Reject broken durable candidate rows without fetching their BLOBs."""
        if (isinstance(mask_size, bool) or not isinstance(mask_size, int) or mask_size < 24
                or not isinstance(header, bytes) or len(header) != 24
                or header[:8] != b"\x89PNG\r\n\x1a\n" or header[8:12] != b"\x00\x00\x00\r"
                or header[12:16] != b"IHDR" or int.from_bytes(header[16:20], "big") <= 0
                or int.from_bytes(header[20:24], "big") <= 0):
            raise ValueError("workspace candidate PNG is invalid")

    @staticmethod
    def _manual_revision_db(db: sqlite3.Connection, image_id: str, expected: int | None = None) -> int:
        row = db.execute("SELECT manual_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
        if row is None:
            raise ValueError("workspace image is missing")
        revision = int(row["manual_revision"])
        if expected is not None and expected != revision:
            raise ClientError("別の画面で手描きの編集内容が変更されました。", "manual_revision_conflict")
        return revision

    def _save_manual_db(self, db: sqlite3.Connection, image_id: str, payload: dict[str, Any], decoder: Any, *, record_history: bool = True) -> int:
        manual_revision = self._manual_revision_db(db, image_id, payload.get("expectedManualRevision")) + 1
        removed = payload.get("removedCandidateIds", [])
        if not isinstance(removed, list) or any(not isinstance(item, str) for item in removed):
            raise ValueError("invalid removed candidates")
        has_effective_mask = payload.get("hasEffectiveMask")
        if not isinstance(has_effective_mask, bool):
            raise ValueError("invalid effective mask")
        # Browser stroke history is an interaction cache, not a second durable
        # journal.  The SQLite operation delta below is the single source of
        # truth for undo/redo after reopening a project.
        history_json = "{}"
        request_keys = {"add": "add", "exclusion": "exclusion", "exclusionErase": "exclusionErase"}
        dirty_layers = payload.get("dirtyLayers")
        if dirty_layers is None:
            dirty = set(request_keys)
        elif not isinstance(dirty_layers, list) or any(layer not in request_keys for layer in dirty_layers):
            raise ValueError("invalid manual dirty layers")
        else:
            dirty = set(dirty_layers)
        decoded = {layer: decoder(payload.get(request_keys[layer])) for layer in dirty}
        raw_rois = payload.get("dirtyRois", {})
        if not isinstance(raw_rois, dict):
            raise ValueError("invalid manual dirty regions")
        rois: dict[str, tuple[int, int, int, int]] = {}
        for layer, raw in raw_rois.items():
            if layer not in dirty or not isinstance(raw, dict):
                raise ValueError("invalid manual dirty regions")
            values = tuple(raw.get(key) for key in ("left", "top", "right", "bottom"))
            if any(isinstance(value, bool) or not isinstance(value, int) for value in values) or values[0] < 0 or values[1] < 0 or values[2] <= values[0] or values[3] <= values[1]:
                raise ValueError("invalid manual dirty regions")
            rois[layer] = values
        before = self._history_state_db(db, image_id)
        previous_layers = before.get("_manual_raw") or {}
        layers = {
            "add": decoded["add"] if "add" in dirty else previous_layers.get("add"),
            "exclusion": decoded["exclusion"] if "exclusion" in dirty else previous_layers.get("exclusion"),
            "erase": decoded["exclusionErase"] if "exclusionErase" in dirty else previous_layers.get("erase"),
        }
        # The history XOR validates each changed PNG in this transaction.
        # Area fill records history separately, after its candidate edits.
        if not record_history:
            for key, mask in layers.items():
                if mask != previous_layers.get(key):
                    self._require_png_mask(mask)
        image = db.execute("SELECT candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
        revision = int(image["candidate_revision"])
        valid_ids = {str(row["candidate_id"]) for row in db.execute(
            "SELECT candidate_id FROM candidates WHERE image_id=? AND deleted=0", (image_id,)
        )}
        # Candidate IDs are revision-local. Persisting only current IDs keeps
        # an old editor tab from suppressing a newly detected mask.
        removed = sorted(set(removed) & valid_ids)
        updated_at = time.time_ns()
        db.execute("""INSERT INTO manual_edits(
                image_id,add_png,exclusion_png,exclusion_erase_png,manual_enabled,exclusion_enabled,
                exclusion_erase_enabled,exclusion_forced,removed_candidate_ids,candidate_revision,
                has_effective_mask,history_json,updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(image_id) DO UPDATE SET
                add_png=excluded.add_png,exclusion_png=excluded.exclusion_png,exclusion_erase_png=excluded.exclusion_erase_png,
                manual_enabled=excluded.manual_enabled,exclusion_enabled=excluded.exclusion_enabled,exclusion_erase_enabled=excluded.exclusion_erase_enabled,
                exclusion_forced=excluded.exclusion_forced,removed_candidate_ids=excluded.removed_candidate_ids,candidate_revision=excluded.candidate_revision,has_effective_mask=excluded.has_effective_mask,history_json=excluded.history_json,updated_at=excluded.updated_at""",
            (image_id,layers["add"],layers["exclusion"],layers["erase"],int(payload.get("manualEnabled", True)),int(payload.get("manualExclusionEnabled", True)),int(payload.get("manualExclusionEraseEnabled", True)),int(payload.get("manualExclusionForced", True)),json.dumps(removed),revision,int(has_effective_mask),history_json,updated_at))
        db.execute("UPDATE images SET manual_revision=?,updated_at=? WHERE image_id=?", (manual_revision, updated_at, image_id))
        if record_history:
            self._record_history_db(db, image_id, before, self._history_state_db(db, image_id), manual_rois={
                "add": rois.get("add"), "exclusion": rois.get("exclusion"), "erase": rois.get("exclusionErase"),
            })
        return manual_revision

    def save_area_fill(self, image_id: str, candidates: list[Any], revision: int,
                       expected_revision: int, payload: dict[str, Any], decoder: Any) -> int:
        """Commit candidate cuts and the new manual fill as one undo operation."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                self._manual_revision_db(db, image_id, payload["expectedManualRevision"])
                before = self._history_state_db(db, image_id)
                self._write_candidate_state_db(db, image_id, revision, candidates, payload["hasEffectiveMask"],
                                               replace=True, expected_revision=expected_revision,
                                               require_candidate_masks=True, record_history=False)
                manual_revision = self._save_manual_db(db, image_id, payload, decoder, record_history=False)
                self._record_history_db(db, image_id, before, self._history_state_db(db, image_id))
                db.execute("COMMIT")
                return manual_revision
            except Exception:
                db.execute("ROLLBACK")
                raise

    def save_manual(self, image_id: str, payload: dict[str, Any], decoder: Any) -> int:
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                version = self._save_manual_db(db, image_id, payload, decoder)
                db.execute("COMMIT")
                return version
            except Exception:
                db.execute("ROLLBACK")
                raise

    def manual_mask_statuses(self, image_ids: list[str]) -> dict[str, tuple[bool, int, int]]:
        if not image_ids:
            return {}
        with self._connect() as db:
            result: dict[str, tuple[bool, int, int]] = {}
            for chunk in _chunks(db, image_ids):
                rows = db.execute(
                    f"""SELECT images.image_id,images.manual_revision,manual_edits.has_effective_mask,manual_edits.candidate_revision
                        FROM images LEFT JOIN manual_edits ON images.image_id=manual_edits.image_id
                        WHERE images.image_id IN ({','.join('?' for _ in chunk)})""",
                    chunk,
                ).fetchall()
                result.update({str(row["image_id"]): (bool(row["has_effective_mask"]), int(row["candidate_revision"]) if row["candidate_revision"] is not None else -1, int(row["manual_revision"])) for row in rows})
        return result

    def delete_manual(self, image_ids: list[str], *, expected_revision: int | None = None) -> dict[str, int]:
        revisions = {}
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for image_id in image_ids:
                revision = self._manual_revision_db(db, image_id, expected_revision)
                before = self._history_state_db(db, image_id)
                deleted = db.execute("DELETE FROM manual_edits WHERE image_id=?", (image_id,)).rowcount
                if deleted:
                    revision += 1
                    db.execute("UPDATE images SET manual_revision=?,updated_at=? WHERE image_id=?", (revision, time.time_ns(), image_id))
                    self._record_history_db(db, image_id, before, self._history_state_db(db, image_id))
                revisions[image_id] = revision
        return revisions

    @staticmethod
    def _pack_blob(value: bytes | None) -> str | None:
        return None if value is None else base64.b64encode(value).decode("ascii")

    @staticmethod
    def _unpack_blob(value: Any) -> bytes | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("workspace history is invalid")
        try:
            return base64.b64decode(value, validate=True)
        except (ValueError, TypeError) as exc:
            raise ValueError("workspace history is invalid") from exc

    def history_state(self, image_id: str) -> dict[str, Any]:
        """Capture durable edit metadata without copying mask PNGs into history.

        The private raw layer values are used only while one operation is being
        committed to derive a compact XOR delta.  They are never serialized.
        Candidate PNGs remain in ``candidates`` and are referenced by ID.
        """
        with self._connect() as db:
            return self._history_state_db(db, image_id)

    def _history_state_db(self, db: sqlite3.Connection, image_id: str) -> dict[str, Any]:
        """Capture a history state on the caller's transaction connection."""
        image = db.execute("SELECT catalog_id,candidate_revision,hidden,reviewed FROM images WHERE image_id=?", (image_id,)).fetchone()
        if image is None:
            raise ValueError("workspace image is missing")
        candidates = db.execute("""SELECT candidates.candidate_id,label_token,confidence,enabled,color,source,origin,
            refinement,role,forced,deleted,candidate_metadata.expand_px FROM candidates
            LEFT JOIN candidate_metadata USING(image_id,candidate_id) WHERE candidates.image_id=? AND candidates.deleted=0
            ORDER BY candidates.candidate_id""", (image_id,)).fetchall()
        manual = db.execute("SELECT * FROM manual_edits WHERE image_id=?", (image_id,)).fetchone()
        packed_candidates = []
        for row in candidates:
            packed_candidates.append({
                "id": str(row["candidate_id"]), "label": str(row["label_token"]), "confidence": row["confidence"],
                "enabled": bool(row["enabled"]), "color": str(row["color"]),
                "source": str(row["source"]), "origin": str(row["origin"]), "refinement": row["refinement"],
                "role": str(row["role"]), "forced": bool(row["forced"]), "deleted": bool(row["deleted"]),
                "expandPx": int(row["expand_px"] or 0),
            })
        packed_manual = None
        manual_raw: dict[str, bytes | None] | None = None
        if manual is not None:
            manual_raw = {"add": manual["add_png"], "exclusion": manual["exclusion_png"], "erase": manual["exclusion_erase_png"]}
            packed_manual = {
                "manualEnabled": bool(manual["manual_enabled"]),
                "exclusionEnabled": bool(manual["exclusion_enabled"]), "eraseEnabled": bool(manual["exclusion_erase_enabled"]),
                "exclusionForced": bool(manual["exclusion_forced"]), "removed": str(manual["removed_candidate_ids"]),
                "revision": int(manual["candidate_revision"]), "effective": bool(manual["has_effective_mask"]),
            }
        transform = db.execute("SELECT flip_horizontal,flip_vertical FROM image_transforms WHERE image_id=?", (image_id,)).fetchone()
        return {"catalog": str(image["catalog_id"]), "revision": int(image["candidate_revision"]),
                "flags": {"hidden": bool(image["hidden"]), "reviewed": bool(image["reviewed"])},
                "transform": {"flipHorizontal": bool(transform["flip_horizontal"]) if transform else False,
                              "flipVertical": bool(transform["flip_vertical"]) if transform else False},
                "candidates": packed_candidates, "manual": packed_manual, "_manual_raw": manual_raw}

    def export_state(self, image_id: str) -> dict[str, Any]:
        """Return current masks for an explicit mask download, never history."""
        state = self.history_state(image_id)
        with self._connect() as db:
            rows = db.execute("SELECT candidate_id,mask_png FROM candidates WHERE image_id=?", (image_id,)).fetchall()
        masks = {str(row["candidate_id"]): row["mask_png"] for row in rows}
        for candidate in state["candidates"]:
            raw = masks.get(candidate["id"])
            self._require_png_mask(raw)
            candidate["mask"] = self._pack_blob(raw)
        manual = state.get("manual")
        if manual is not None:
            raw = state.get("_manual_raw") or {}
            manual.update({key: self._pack_blob(raw.get(key)) for key in ("add", "exclusion", "erase")})
        return self._history_public_state(state)

    def iter_project_export_states(self, catalog_id: str):
        """Yield one consistent project export from a temporary SQLite snapshot."""
        with tempfile.TemporaryDirectory(prefix="mozarie-export-", dir=self.path.parent) as directory:
            snapshot_path = Path(directory) / "project.sqlite3"
            with self._connect() as db:
                db.execute("BEGIN")
                try:
                    db.execute("ATTACH DATABASE ? AS export_snapshot", (str(snapshot_path),))
                    db.execute("""CREATE TABLE export_snapshot.images AS
                        SELECT image.image_id,image.relative_path,image.width,image.height,image.source_id,
                            source.display_name,transform.flip_horizontal,transform.flip_vertical
                        FROM main.images AS image
                        JOIN main.project_sources AS source ON source.source_id=image.source_id
                        LEFT JOIN main.image_transforms AS transform ON transform.image_id=image.image_id
                        WHERE image.catalog_id=? AND image.hidden=0""", (catalog_id,))
                    db.execute("""CREATE TABLE export_snapshot.candidates AS
                        SELECT candidate.image_id,candidate.candidate_id,candidate.mask_png,candidate.enabled,
                            candidate.role,candidate.forced,metadata.expand_px
                        FROM main.candidates AS candidate
                        JOIN main.images AS image ON image.image_id=candidate.image_id
                        LEFT JOIN main.candidate_metadata AS metadata
                            ON metadata.image_id=candidate.image_id AND metadata.candidate_id=candidate.candidate_id
                        WHERE image.catalog_id=? AND image.hidden=0 AND candidate.deleted=0 AND candidate.enabled=1""", (catalog_id,))
                    db.execute("""CREATE TABLE export_snapshot.manual_edits AS
                        SELECT manual.image_id,manual.add_png,manual.exclusion_png,manual.exclusion_erase_png,
                            manual.manual_enabled,manual.exclusion_enabled,manual.exclusion_erase_enabled,
                            manual.exclusion_forced,manual.removed_candidate_ids
                        FROM main.manual_edits AS manual
                        JOIN main.images AS image ON image.image_id=manual.image_id
                        WHERE image.catalog_id=? AND image.hidden=0""", (catalog_id,))
                    db.execute("COMMIT")
                except Exception:
                    db.execute("ROLLBACK")
                    raise
            with sqlite3.connect(snapshot_path, factory=_ClosingConnection) as db:
                db.row_factory = sqlite3.Row
                images = db.execute("SELECT * FROM images ORDER BY image_id")
                candidate_rows = iter(db.execute("""SELECT * FROM candidates
                    ORDER BY image_id,candidate_id"""))
                manual_rows = iter(db.execute("SELECT * FROM manual_edits ORDER BY image_id"))
                try:
                    candidate = next(candidate_rows, None)
                    manual = next(manual_rows, None)
                    for image in images:
                        image_id = str(image["image_id"])
                        candidates: list[dict[str, Any]] = []
                        while candidate is not None and str(candidate["image_id"]) == image_id:
                            candidates.append({
                                "id": str(candidate["candidate_id"]), "mask": candidate["mask_png"], "enabled": bool(candidate["enabled"]),
                                "role": str(candidate["role"]), "forced": bool(candidate["forced"]), "expandPx": int(candidate["expand_px"] or 0),
                            })
                            candidate = next(candidate_rows, None)
                        current_manual = manual if manual is not None and str(manual["image_id"]) == image_id else None
                        if current_manual is not None:
                            manual = next(manual_rows, None)
                        yield {
                            "image": {"id": image_id, "relativePath": str(image["relative_path"]),
                                      "width": int(image["width"]), "height": int(image["height"]),
                                      "sourceId": str(image["source_id"]), "sourceDisplay": str(image["display_name"]),
                                      "flipH": bool(image["flip_horizontal"]), "flipV": bool(image["flip_vertical"])},
                            "candidates": candidates,
                            "manual": None if current_manual is None else {
                                "add": current_manual["add_png"], "exclusion": current_manual["exclusion_png"], "erase": current_manual["exclusion_erase_png"],
                                "manualEnabled": bool(current_manual["manual_enabled"]), "exclusionEnabled": bool(current_manual["exclusion_enabled"]),
                                "eraseEnabled": bool(current_manual["exclusion_erase_enabled"]), "exclusionForced": bool(current_manual["exclusion_forced"]),
                                "removed": str(current_manual["removed_candidate_ids"]),
                            },
                        }
                finally:
                    images.close()
                    candidate_rows.close()
                    manual_rows.close()

    @staticmethod
    def _history_public_state(state: dict[str, Any]) -> dict[str, Any]:
        return {key: value for key, value in state.items() if key != "_manual_raw"}

    @staticmethod
    def _history_json(state: dict[str, Any]) -> str:
        return json.dumps(WorkspaceStore._history_public_state(state), ensure_ascii=False, separators=(",", ":"), sort_keys=True)

    @classmethod
    def _manual_xor(cls, before: bytes | None, after: bytes | None, roi: tuple[int, int, int, int] | None = None) -> dict[str, Any] | None:
        """Encode only the changed rectangle of a binary manual layer."""
        if before is None and after is None: return None
        if before == after: return None
        try:
            with open_image(io.BytesIO(before if before is not None else after)) as source:
                width, height = source.size
            if roi is None:
                left, top, right, bottom = 0, 0, width, height
            else:
                left, top, right, bottom = roi
                if right > width or bottom > height:
                    raise ValueError("workspace manual dirty region is invalid")
            def pixels(raw: bytes | None) -> np.ndarray:
                if raw is None: return np.zeros((bottom - top, right - left), dtype=np.uint8)
                image = cls._decode_png_mask(raw)
                assert image is not None
                with image:
                    if image.size != (width, height):
                        raise ValueError("workspace manual mask dimensions are invalid")
                    with image.crop((left, top, right, bottom)) as cropped:
                        return np.asarray(cropped, dtype=np.uint8) > 0
            changed = np.logical_xor(pixels(before), pixels(after))
            bounds = mask_bounds(changed)
            if bounds is None: return {"existsBefore": before is not None, "existsAfter": after is not None, "box": None}
            x1, y1, x2, y2 = bounds
            with io.BytesIO() as output, Image.fromarray(changed[y1:y2, x1:x2].astype(np.uint8) * 255) as image:
                image.save(output, format="PNG")
                encoded = base64.b64encode(output.getvalue()).decode("ascii")
            return {"existsBefore": before is not None, "existsAfter": after is not None,
                    "box": [left + x1, top + y1, x2 - x1, y2 - y1], "png": encoded, "size": [width, height]}
        except (MemoryError, OSError, UnidentifiedImageError) as exc:
            raise ValueError("workspace manual mask cannot be decoded") from exc

    @classmethod
    def _manual_delta(cls, before: dict[str, Any], after: dict[str, Any], rois: dict[str, tuple[int, int, int, int]] | None = None) -> dict[str, Any]:
        old = before.get("_manual_raw") or {}; new = after.get("_manual_raw") or {}
        return {key: value for key in ("add", "exclusion", "erase") if (value := cls._manual_xor(old.get(key), new.get(key), (rois or {}).get(key))) is not None}

    @classmethod
    def _apply_manual_xor(cls, raw: bytes | None, change: dict[str, Any], *, forward: bool) -> bytes | None:
        target_exists = bool(change["existsAfter"] if forward else change["existsBefore"])
        box = change.get("box")
        if box is None: return raw if target_exists else None
        size = change.get("size"); encoded = change.get("png")
        if not (isinstance(size, list) and len(size) == 2 and all(isinstance(value, int) and value > 0 for value in size)
                and isinstance(box, list) and len(box) == 4 and all(isinstance(value, int) and value >= 0 for value in box)
                and isinstance(encoded, str)):
            raise ValueError("workspace history is invalid")
        width, height = size; left, top, box_width, box_height = box
        if left + box_width > width or top + box_height > height:
            raise ValueError("workspace history is invalid")
        try:
            if raw is None: canvas = np.zeros((height, width), dtype=np.uint8)
            else:
                image = cls._decode_png_mask(raw)
                assert image is not None
                if image.size != (width, height):
                    raise ValueError("workspace history is invalid")
                canvas = (np.asarray(image, dtype=np.uint8) > 0).astype(np.uint8) * 255
            delta = cls._unpack_blob(encoded)
            cls._require_png_mask(delta)
            assert delta is not None
            image = cls._decode_png_mask(delta)
            assert image is not None
            region = np.asarray(image, dtype=np.uint8) > 0
            if region.shape != (box_height, box_width):
                raise ValueError("workspace history is invalid")
            canvas[top:top + box_height, left:left + box_width] ^= region.astype(np.uint8) * 255
            if not target_exists: return None
            image = Image.new("RGBA", (width, height), (255, 255, 255, 0))
            image.putalpha(Image.fromarray(canvas))
            output = io.BytesIO(); image.save(output, format="PNG"); return output.getvalue()
        except (MemoryError, OSError, UnidentifiedImageError) as exc:
            raise ValueError("workspace history mask cannot be decoded") from exc

    @staticmethod
    def _history_candidate_ids(state: dict[str, Any]) -> set[str]:
        candidates = state.get("candidates", [])
        if not isinstance(candidates, list):
            raise ValueError("workspace history is invalid")
        values = {item.get("id") for item in candidates if isinstance(item, dict)}
        if not all(isinstance(value, str) and value for value in values):
            raise ValueError("workspace history is invalid")
        return values

    @staticmethod
    def _prune_unreferenced_candidates(db: sqlite3.Connection, image_id: str) -> None:
        """Collect discarded redo-only PNGs with indexed reference checks."""
        db.execute("""DELETE FROM candidate_metadata WHERE image_id=? AND candidate_id IN (
            SELECT candidate_id FROM candidates WHERE image_id=? AND deleted=1
            AND NOT EXISTS (SELECT 1 FROM history_candidate_refs WHERE history_candidate_refs.image_id=candidates.image_id
                            AND history_candidate_refs.candidate_id=candidates.candidate_id))""", (image_id, image_id))
        db.execute("""DELETE FROM candidates WHERE image_id=? AND deleted=1
            AND NOT EXISTS (SELECT 1 FROM history_candidate_refs WHERE history_candidate_refs.image_id=candidates.image_id
                            AND history_candidate_refs.candidate_id=candidates.candidate_id)""", (image_id,))

    def begin_history_group(self) -> str:
        """Create a visible multi-image operation before its first image commits."""
        group_id = uuid.uuid4().hex
        with self._lock, self._connect() as db:
            db.execute("INSERT INTO history_groups(group_id,status,created_at) VALUES(?,?,?)", (group_id, "building", time.time_ns()))
        return group_id

    def finish_history_group(self, group_id: str, *, failed: bool = False) -> None:
        """Mark an abandoned building group failed and discard its empty shell."""
        with self._lock, self._connect() as db:
            db.execute("UPDATE history_groups SET status=? WHERE group_id=? AND status='building'", ("failed" if failed else "committed", group_id))
            db.execute("DELETE FROM history_groups WHERE group_id=? AND NOT EXISTS (SELECT 1 FROM history_entries WHERE group_id=?)", (group_id, group_id))

    def _record_history_db(self, db: sqlite3.Connection, image_id: str, before: dict[str, Any], after: dict[str, Any], *, group_id: str | None = None,
                           manual_rois: dict[str, tuple[int, int, int, int]] | None = None) -> None:
        """Append history in the same transaction as the state mutation."""
        before_json = self._history_json(before); after_json = self._history_json(after)
        manual_delta = self._manual_delta(before, after, manual_rois)
        # Manual PNGs deliberately stay out of the public JSON snapshot.  A
        # brush can therefore have identical metadata while still changing a
        # layer; preserve that one durable operation via its compact delta.
        if before_json == after_json and not manual_delta:
            return
        delta_json = json.dumps({"manual": manual_delta}, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        image = db.execute("SELECT catalog_id FROM images WHERE image_id=?", (image_id,)).fetchone()
        if image is None:
            raise ValueError("workspace image is missing")
        if group_id:
            # Direct callers historically supplied a group id themselves.  Such
            # groups are complete immediately; begin_history_group is used for
            # a genuine multi-image batch.
            db.execute("INSERT OR IGNORE INTO history_groups(group_id,status,created_at) VALUES(?,?,?)", (group_id, "committed", time.time_ns()))
        cursor = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (image_id,)).fetchone()
        last = int(cursor["entry_id"]) if cursor and cursor["entry_id"] is not None else 0
        redo_groups = [str(row["group_id"]) for row in db.execute(
            "SELECT DISTINCT group_id FROM history_entries WHERE image_id=? AND entry_id>? AND group_id IS NOT NULL", (image_id, last)
        )]
        db.execute("DELETE FROM history_entries WHERE image_id=? AND entry_id>? AND group_id IS NULL", (image_id, last))
        prune_ids = {image_id}
        for stale_group in redo_groups:
            prune_ids.update(str(row["image_id"]) for row in db.execute("SELECT image_id FROM history_entries WHERE group_id=?", (stale_group,)))
            db.execute("DELETE FROM history_entries WHERE group_id=?", (stale_group,))
            db.execute("DELETE FROM history_groups WHERE group_id=?", (stale_group,))
        entry = db.execute("""INSERT INTO history_entries(catalog_id,image_id,group_id,before_json,after_json,delta_json,created_at)
            VALUES(?,?,?,?,?,?,?)""", (image["catalog_id"], image_id, group_id, before_json, after_json, delta_json, time.time_ns()))
        candidate_ids = self._history_candidate_ids(before) | self._history_candidate_ids(after)
        db.executemany("INSERT INTO history_candidate_refs(entry_id,image_id,candidate_id) VALUES(?,?,?)",
                       ((entry.lastrowid, image_id, candidate_id) for candidate_id in candidate_ids))
        for stale_image_id in prune_ids:
            self._prune_unreferenced_candidates(db, stale_image_id)
        db.execute("""INSERT INTO history_cursors(image_id,entry_id) VALUES(?,?)
            ON CONFLICT(image_id) DO UPDATE SET entry_id=excluded.entry_id""", (image_id, entry.lastrowid))

    def record_history(self, image_id: str, before: dict[str, Any], after: dict[str, Any], *, group_id: str | None = None) -> None:
        """Append one completed operation, dropping only this image's abandoned redo path."""
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                self._record_history_db(db, image_id, before, after, group_id=group_id)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise

    @staticmethod
    def _restore_history_state(db: sqlite3.Connection, image_id: str, state: dict[str, Any], manual_delta: dict[str, Any], *, forward: bool, restore_reviewed: bool = True, rollback_revision: int | None = None, rollback_manual_revision: int | None = None) -> None:
        if not isinstance(state, dict) or not isinstance(state.get("candidates"), list):
            raise ValueError("workspace history is invalid")
        revision = state.get("revision")
        if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
            raise ValueError("workspace history is invalid")
        revision = (int(db.execute("SELECT candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()["candidate_revision"]) + 1
                    if rollback_revision is None else rollback_revision)
        manual = state.get("manual")
        # Candidate PNG BLOBs are immutable operation resources.  Retain rows
        # from later detection generations and switch their metadata/deleted
        # state instead of copying every PNG into history JSON.
        db.execute("UPDATE candidates SET deleted=1 WHERE image_id=?", (image_id,))
        for candidate in state["candidates"]:
            if not isinstance(candidate, dict):
                raise ValueError("workspace history is invalid")
            required = ("id", "label", "color", "source", "origin", "role")
            if any(not isinstance(candidate.get(key), str) for key in required):
                raise ValueError("workspace history is invalid")
            existing = db.execute("SELECT 1 FROM candidates WHERE image_id=? AND candidate_id=?", (image_id, candidate["id"])).fetchone()
            if existing is None:
                raise ValueError("workspace history candidate mask is missing")
            db.execute("""UPDATE candidates SET label_token=?,confidence=?,enabled=?,color=?,source=?,origin=?,refinement=?,role=?,forced=?,deleted=?
                WHERE image_id=? AND candidate_id=?""", (candidate["label"], candidate.get("confidence"), int(bool(candidate.get("enabled"))),
                candidate["color"], candidate["source"], candidate["origin"], candidate.get("refinement"), candidate["role"],
                int(bool(candidate.get("forced"))), int(bool(candidate.get("deleted"))), image_id, candidate["id"]))
            expand_px = candidate.get("expandPx", 0)
            if isinstance(expand_px, bool) or not isinstance(expand_px, int) or expand_px < 0:
                raise ValueError("workspace history is invalid")
            db.execute("""INSERT INTO candidate_metadata(image_id,candidate_id,expand_px) VALUES(?,?,?)
                ON CONFLICT(image_id,candidate_id) DO UPDATE SET expand_px=excluded.expand_px""", (image_id, candidate["id"], expand_px))
        current = db.execute("SELECT * FROM manual_edits WHERE image_id=?", (image_id,)).fetchone()
        current_blobs = {"add": current["add_png"] if current else None, "exclusion": current["exclusion_png"] if current else None,
                         "erase": current["exclusion_erase_png"] if current else None}
        blobs = tuple(WorkspaceStore._apply_manual_xor(current_blobs[key], manual_delta[key], forward=forward)
                      if key in manual_delta else current_blobs[key] for key in ("add", "exclusion", "erase"))
        db.execute("DELETE FROM manual_edits WHERE image_id=?", (image_id,))
        if manual is not None:
            if not isinstance(manual, dict):
                raise ValueError("workspace history is invalid")
            for blob in blobs: WorkspaceStore._require_png_mask(blob)
            for key in ("removed",):
                if not isinstance(manual.get(key), str):
                    raise ValueError("workspace history is invalid")
            db.execute("""INSERT INTO manual_edits(image_id,add_png,exclusion_png,exclusion_erase_png,manual_enabled,exclusion_enabled,
                exclusion_erase_enabled,exclusion_forced,removed_candidate_ids,candidate_revision,has_effective_mask,history_json,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""", (image_id, *blobs, int(bool(manual.get("manualEnabled"))),
                int(bool(manual.get("exclusionEnabled"))), int(bool(manual.get("eraseEnabled"))), int(bool(manual.get("exclusionForced"))),
                manual["removed"], revision, int(bool(manual.get("effective"))), "{}", time.time_ns()))
        flags = state.get("flags", {})
        if not isinstance(flags, dict) or not isinstance(flags.get("hidden", False), bool) or not isinstance(flags.get("reviewed", False), bool):
            raise ValueError("workspace history is invalid")
        db.execute("UPDATE images SET candidate_revision=?,hidden=?,reviewed=CASE WHEN ? THEN ? ELSE reviewed END,updated_at=? WHERE image_id=?",
                   (revision, int(flags.get("hidden", False)), int(restore_reviewed), int(flags.get("reviewed", False)), time.time_ns(), image_id))
        db.execute("UPDATE images SET manual_revision=COALESCE(?,manual_revision+1) WHERE image_id=?", (rollback_manual_revision, image_id))
        transform = state.get("transform", {"flipHorizontal": False, "flipVertical": False})
        if not isinstance(transform, dict) or not isinstance(transform.get("flipHorizontal", False), bool) or not isinstance(transform.get("flipVertical", False), bool):
            raise ValueError("workspace history is invalid")
        current_transform = db.execute("SELECT source_flip_horizontal,source_flip_vertical,revision FROM image_transforms WHERE image_id=?", (image_id,)).fetchone()
        source_h = bool(current_transform["source_flip_horizontal"]) if current_transform else False
        source_v = bool(current_transform["source_flip_vertical"]) if current_transform else False
        next_revision = int(current_transform["revision"]) + 1 if current_transform else 1
        db.execute("""INSERT INTO image_transforms(image_id,flip_horizontal,flip_vertical,source_flip_horizontal,source_flip_vertical,revision)
            VALUES(?,?,?,?,?,?) ON CONFLICT(image_id) DO UPDATE SET flip_horizontal=excluded.flip_horizontal,
            flip_vertical=excluded.flip_vertical,revision=excluded.revision""",
            (image_id, int(transform["flipHorizontal"]), int(transform["flipVertical"]), int(source_h), int(source_v), next_revision))

    def history_status(self, image_id: str) -> dict[str, bool]:
        with self._connect() as db:
            cursor = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (image_id,)).fetchone()
            current = int(cursor["entry_id"]) if cursor and cursor["entry_id"] is not None else 0
            undo_entry = db.execute("SELECT * FROM history_entries WHERE entry_id=? AND image_id=?", (current, image_id)).fetchone() if current else None
            redo_entry = db.execute("SELECT * FROM history_entries WHERE image_id=? AND entry_id>? ORDER BY entry_id LIMIT 1", (image_id, current)).fetchone()
            def group_ready(entry: sqlite3.Row | None, direction: str) -> bool:
                if entry is None or not entry["group_id"]: return entry is not None
                group = db.execute("SELECT status FROM history_groups WHERE group_id=?", (entry["group_id"],)).fetchone()
                if group is None or str(group["status"]) != "committed":
                    return False
                members = db.execute("SELECT image_id,entry_id FROM history_entries WHERE group_id=?", (entry["group_id"],)).fetchall()
                for member in members:
                    cursor_row = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (member["image_id"],)).fetchone()
                    cursor_id = int(cursor_row["entry_id"]) if cursor_row and cursor_row["entry_id"] is not None else 0
                    if direction == "undo" and cursor_id != int(member["entry_id"]): return False
                    if direction == "redo":
                        previous = db.execute("SELECT entry_id FROM history_entries WHERE image_id=? AND entry_id<? ORDER BY entry_id DESC LIMIT 1", (member["image_id"], member["entry_id"])).fetchone()
                        if cursor_id != (int(previous["entry_id"]) if previous else 0):
                            return False
                return True
            can_undo = group_ready(undo_entry, "undo")
            can_redo = group_ready(redo_entry, "redo")
            return {"canUndo": can_undo, "canRedo": can_redo}

    def history_members(self, image_id: str, direction: str) -> list[str]:
        """Read the next undo/redo group before callers acquire image locks."""
        if direction not in {"undo", "redo"}:
            raise ValueError("invalid history direction")
        with self._connect() as db:
            cursor = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (image_id,)).fetchone()
            current = int(cursor["entry_id"]) if cursor and cursor["entry_id"] is not None else 0
            if direction == "undo":
                entry = db.execute("SELECT * FROM history_entries WHERE entry_id=? AND image_id=?", (current, image_id)).fetchone() if current else None
            else:
                entry = db.execute("SELECT * FROM history_entries WHERE image_id=? AND entry_id>? ORDER BY entry_id LIMIT 1", (image_id, current)).fetchone()
            if entry is None:
                return []
            if entry["group_id"]:
                return [str(row["image_id"]) for row in db.execute(
                    "SELECT image_id FROM history_entries WHERE group_id=? ORDER BY image_id", (entry["group_id"],)
                )]
            return [image_id]

    def restore_history(
        self, image_id: str, direction: str, member_guard: Callable[[list[str]], None] | None = None,
        expected_members: list[str] | None = None,
        _rollback_revisions: dict[str, int] | None = None,
        _rollback_manual_revisions: dict[str, int] | None = None,
    ) -> list[str]:
        if direction not in {"undo", "redo"}:
            raise ValueError("invalid history direction")
        with self._lock, self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                cursor = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (image_id,)).fetchone()
                current = int(cursor["entry_id"]) if cursor and cursor["entry_id"] is not None else 0
                if direction == "undo":
                    entry = db.execute("SELECT * FROM history_entries WHERE entry_id=? AND image_id=?", (current, image_id)).fetchone() if current else None
                else:
                    entry = db.execute("SELECT * FROM history_entries WHERE image_id=? AND entry_id>? ORDER BY entry_id LIMIT 1", (image_id, current)).fetchone()
                if entry is None:
                    db.execute("COMMIT"); return []
                entries = db.execute("SELECT * FROM history_entries WHERE group_id=? ORDER BY entry_id", (entry["group_id"],)).fetchall() if entry["group_id"] else [entry]
                record_ids = [str(member["image_id"]) for member in entries]
                if expected_members is not None and set(record_ids) != set(expected_members):
                    db.execute("COMMIT"); return []
                if entry["group_id"]:
                    group = db.execute("SELECT status FROM history_groups WHERE group_id=?", (entry["group_id"],)).fetchone()
                    if group is None or str(group["status"]) != "committed":
                        db.execute("COMMIT"); return []
                    for member in entries:
                        cursor_row = db.execute("SELECT entry_id FROM history_cursors WHERE image_id=?", (member["image_id"],)).fetchone()
                        cursor_id = int(cursor_row["entry_id"]) if cursor_row and cursor_row["entry_id"] is not None else 0
                        if direction == "undo":
                            expected = int(member["entry_id"])
                        else:
                            previous = db.execute("SELECT entry_id FROM history_entries WHERE image_id=? AND entry_id<? ORDER BY entry_id DESC LIMIT 1", (member["image_id"], member["entry_id"])).fetchone()
                            expected = int(previous["entry_id"]) if previous else 0
                        if cursor_id != expected:
                            db.execute("COMMIT"); return []
                if member_guard is not None:
                    member_guard(record_ids)
                changed: list[str] = []
                for member in entries:
                    before = json.loads(str(member["before_json"]))
                    after = json.loads(str(member["after_json"]))
                    if not isinstance(before, dict) or not isinstance(after, dict):
                        raise ValueError("workspace history is invalid")
                    state = before if direction == "undo" else after
                    # Only an explicit flag operation restores its review bit.
                    # Editing history (including old snapshots) must keep the
                    # user's current review choice.
                    flag_only = {key: value for key, value in before.items() if key != "flags"} == {key: value for key, value in after.items() if key != "flags"}
                    before_flags, after_flags = before.get("flags", {}), after.get("flags", {})
                    if not isinstance(before_flags, dict) or not isinstance(after_flags, dict):
                        raise ValueError("workspace history is invalid")
                    review_changed = before_flags.get("reviewed") != after_flags.get("reviewed")
                    try:
                        delta = json.loads(str(member["delta_json"]))
                    except (TypeError, ValueError, json.JSONDecodeError) as exc:
                        raise ValueError("workspace history is invalid") from exc
                    if not isinstance(delta, dict) or not isinstance(delta.get("manual", {}), dict):
                        raise ValueError("workspace history is invalid")
                    self._restore_history_state(db, str(member["image_id"]), state, delta.get("manual", {}),
                                                forward=direction == "redo", restore_reviewed=flag_only and review_changed,
                                                rollback_revision=(_rollback_revisions or {}).get(str(member["image_id"])),
                                                rollback_manual_revision=(_rollback_manual_revisions or {}).get(str(member["image_id"])))
                    if direction == "undo":
                        previous = db.execute("SELECT entry_id FROM history_entries WHERE image_id=? AND entry_id<? ORDER BY entry_id DESC LIMIT 1", (member["image_id"], member["entry_id"])).fetchone()
                        db.execute("""INSERT INTO history_cursors(image_id,entry_id) VALUES(?,?)
                            ON CONFLICT(image_id) DO UPDATE SET entry_id=excluded.entry_id""", (member["image_id"], previous["entry_id"] if previous else None))
                    else:
                        db.execute("""INSERT INTO history_cursors(image_id,entry_id) VALUES(?,?)
                            ON CONFLICT(image_id) DO UPDATE SET entry_id=excluded.entry_id""", (member["image_id"], member["entry_id"]))
                    changed.append(str(member["image_id"]))
                db.execute("COMMIT")
                return changed
            except Exception:
                db.execute("ROLLBACK")
                raise

    def manual(self, image_id: str, encoder: Any) -> dict[str, Any] | None:
        with self._connect() as db:
            row = db.execute("SELECT * FROM manual_edits WHERE image_id=?", (image_id,)).fetchone()
            image = db.execute("SELECT candidate_revision FROM images WHERE image_id=?", (image_id,)).fetchone()
            valid_ids = {str(item["candidate_id"]) for item in db.execute(
                "SELECT candidate_id FROM candidates WHERE image_id=? AND deleted=0", (image_id,)
            )}
        if not row: return None
        masks = (row["add_png"], row["exclusion_png"], row["exclusion_erase_png"])
        if encoder is not None:
            for mask in masks:
                self._require_png_mask(mask)
        removed = json.loads(row["removed_candidate_ids"])
        if not isinstance(removed, list) or any(not isinstance(item, str) for item in removed):
            raise ValueError("workspace removed candidates are invalid")
        current_revision = int(image["candidate_revision"]) if image else int(row["candidate_revision"])
        if set(removed) - valid_ids:
            raise ValueError("workspace removed candidates are invalid")
        try:
            history = json.loads(str(row["history_json"]))
        except (TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError("workspace history is invalid") from exc
        if not isinstance(history, dict):
            raise ValueError("workspace history is invalid")
        # Incremental edits consume raw PNGs directly during mask composition.
        add, exclusion, erase = masks if encoder is None else map(encoder, masks)
        return {"add": add, "exclusion": exclusion, "exclusionErase": erase, "manualEnabled": bool(row["manual_enabled"]), "manualExclusionEnabled": bool(row["exclusion_enabled"]), "manualExclusionEraseEnabled": bool(row["exclusion_erase_enabled"]), "manualExclusionForced": bool(row["exclusion_forced"]), "removedCandidateIds": removed, "candidateRevision": current_revision, "hasEffectiveMask": bool(row["has_effective_mask"]), "history": history}
