import sqlite3

import pytest

from app.backup import backup_database
from app.db import initialize_database, transaction


def test_fresh_and_legacy_database_migrate_without_losing_data(tmp_path):
    fresh = tmp_path / "fresh.db"
    initialize_database(str(fresh))
    with sqlite3.connect(fresh) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
        assert db.execute("SELECT name FROM sqlite_master WHERE name='jobs'").fetchone()

    legacy = tmp_path / "legacy.db"
    with sqlite3.connect(legacy) as db:
        db.execute("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL)")
        db.execute("INSERT INTO projects VALUES ('kept', 'Keep me', '', 'now', 'now')")
    initialize_database(str(legacy))
    with sqlite3.connect(legacy) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1
        assert db.execute("SELECT name FROM projects WHERE id='kept'").fetchone()[0] == "Keep me"
        assert db.execute("SELECT name FROM sqlite_master WHERE name='settings'").fetchone()


def test_backup_restores_complete_database(tmp_path):
    source, backup = tmp_path / "source.db", tmp_path / "backup.db"
    initialize_database(str(source))
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO projects VALUES ('p', 'Project', 'd', 't', 't')")
    backup_database(source, backup)
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT name FROM projects WHERE id='p'").fetchone()[0] == "Project"
        assert db.execute("PRAGMA user_version").fetchone()[0] == 1


def test_backup_rejects_same_source_and_destination(tmp_path):
    path = tmp_path / "db.sqlite"
    initialize_database(str(path))
    with pytest.raises(ValueError):
        backup_database(path, path)
