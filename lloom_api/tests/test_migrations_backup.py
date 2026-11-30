import sqlite3

import pytest

from app.backup import backup_database
from app.db import initialize_database, transaction


def test_fresh_and_legacy_database_migrate_without_losing_data(tmp_path):
    fresh = tmp_path / "fresh.db"
    initialize_database(str(fresh))
    with sqlite3.connect(fresh) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT name FROM sqlite_master WHERE name='jobs'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='sessions'").fetchone()

    legacy = tmp_path / "legacy.db"
    with sqlite3.connect(legacy) as db:
        db.execute("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL)")
        db.execute("INSERT INTO projects VALUES ('kept', 'Keep me', '', 'now', 'now')")
    initialize_database(str(legacy))
    with sqlite3.connect(legacy) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT name FROM projects WHERE id='kept'").fetchone()[0] == "Keep me"
        assert db.execute("SELECT name FROM sqlite_master WHERE name='settings'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='users'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='sessions'").fetchone()


def test_migration_two_is_idempotent_and_rejects_future_version(tmp_path):
    path = tmp_path / "version.db"
    initialize_database(str(path))
    initialize_database(str(path))
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        db.execute("PRAGMA user_version = 99")
    with pytest.raises(RuntimeError, match="newer than this application supports"):
        initialize_database(str(path))


def test_version_one_upgrade_preserves_analysis_and_model_settings(tmp_path):
    path = tmp_path / "version-one.db"
    initialize_database(str(path))
    with sqlite3.connect(path) as db:
        db.execute("INSERT INTO projects VALUES ('kept', 'Existing project', 'description', 'created', 'opened')")
        db.execute("INSERT INTO settings VALUES (1, 'openai', 'default', 'not-a-real-key')")
        db.execute("DROP TABLE sessions")
        db.execute("DROP TABLE oauth_transactions")
        db.execute("DROP TABLE users")
        db.execute("PRAGMA user_version = 1")
    initialize_database(str(path))
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT name, description FROM projects WHERE id='kept'").fetchone() == ("Existing project", "description")
        assert db.execute("SELECT provider, model, api_key FROM settings WHERE id=1").fetchone() == ("openai", "default", "not-a-real-key")


def test_backup_restores_complete_database(tmp_path):
    source, backup = tmp_path / "source.db", tmp_path / "backup.db"
    initialize_database(str(source))
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO projects VALUES ('p', 'Project', 'd', 't', 't')")
    backup_database(source, backup)
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT name FROM projects WHERE id='p'").fetchone()[0] == "Project"
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2


def test_backup_rejects_same_source_and_destination(tmp_path):
    path = tmp_path / "db.sqlite"
    initialize_database(str(path))
    with pytest.raises(ValueError):
        backup_database(path, path)
