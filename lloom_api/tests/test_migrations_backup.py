import sqlite3

import pytest

from app.backup import backup_database
from app.db import initialize_database, transaction
from app.credentials import generate_key


def test_fresh_and_legacy_database_migrate_without_losing_data(tmp_path, monkeypatch):
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    fresh = tmp_path / "fresh.db"
    initialize_database(str(fresh))
    with sqlite3.connect(fresh) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 3
        assert db.execute("SELECT name FROM sqlite_master WHERE name='jobs'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='sessions'").fetchone()

    legacy = tmp_path / "legacy.db"
    with sqlite3.connect(legacy) as db:
        db.execute("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL)")
        db.execute("INSERT INTO projects VALUES ('kept', 'Keep me', '', 'now', 'now')")
    initialize_database(str(legacy))
    with sqlite3.connect(legacy) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 3
        assert db.execute("SELECT name FROM projects WHERE id='kept'").fetchone()[0] == "Keep me"
        assert db.execute("SELECT name FROM sqlite_master WHERE name='settings'").fetchone() is None
        assert db.execute("SELECT name FROM sqlite_master WHERE name='user_model_settings'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='users'").fetchone()
        assert db.execute("SELECT name FROM sqlite_master WHERE name='sessions'").fetchone()


def test_migration_three_is_idempotent_and_rejects_future_version(tmp_path):
    path = tmp_path / "version.db"
    initialize_database(str(path))
    initialize_database(str(path))
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 3
        db.execute("PRAGMA user_version = 99")
    with pytest.raises(RuntimeError, match="newer than this application supports"):
        initialize_database(str(path))


def test_migration_three_quarantines_legacy_credentials(tmp_path, monkeypatch):
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    path = tmp_path / "version-one.db"
    with sqlite3.connect(path) as db:
        db.executescript("""
          CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL);
          CREATE TABLE datasets (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT, format TEXT, file_blob BLOB, columns_json TEXT, text_columns_json TEXT, row_count INTEGER, sample_rows_json TEXT, id_column TEXT, created_at TEXT);
          CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, dataset_id TEXT NOT NULL);
          CREATE TABLE jobs (id TEXT PRIMARY KEY, run_id TEXT NOT NULL);
          CREATE TABLE settings (id INTEGER PRIMARY KEY, provider TEXT, model TEXT, api_key TEXT);
          CREATE TABLE users (id TEXT PRIMARY KEY, identity_provider TEXT, provider_sub TEXT, created_at TEXT, updated_at TEXT);
          PRAGMA user_version=2;
        """)
        db.execute("INSERT INTO projects (id,name,description,created_at,last_opened_at) VALUES ('kept', 'Existing project', 'description', 'created', 'opened')")
        db.execute("INSERT INTO settings VALUES (1, 'openai', 'default', 'not-a-real-key')")
    initialize_database(str(path))
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 3
        assert db.execute("SELECT name, description FROM projects WHERE id='kept'").fetchone() == ("Existing project", "description")
        assert db.execute("SELECT name FROM sqlite_master WHERE name='settings'").fetchone() is None
        assert db.execute("SELECT provider, model FROM legacy_model_credentials WHERE id=1").fetchone() == ("openai", "default")
        assert b"not-a-real-key" not in db.execute("SELECT api_key_ciphertext FROM legacy_model_credentials").fetchone()[0]


def test_migration_three_refuses_inconsistent_legacy_run_dataset_links(tmp_path):
    path = tmp_path / "inconsistent-v2.db"
    with sqlite3.connect(path) as db:
        db.executescript("""
          CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, created_at TEXT NOT NULL, last_opened_at TEXT NOT NULL);
          CREATE TABLE datasets (id TEXT PRIMARY KEY, project_id TEXT NOT NULL);
          CREATE TABLE runs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, dataset_id TEXT NOT NULL);
          CREATE TABLE jobs (id TEXT PRIMARY KEY, run_id TEXT NOT NULL);
          CREATE TABLE settings (id INTEGER PRIMARY KEY, provider TEXT, model TEXT, api_key TEXT);
          CREATE TABLE users (id TEXT PRIMARY KEY);
          INSERT INTO projects VALUES ('p1','One','','t','t');
          INSERT INTO projects VALUES ('p2','Two','','t','t');
          INSERT INTO datasets VALUES ('d2','p2');
          INSERT INTO runs VALUES ('r1','p1','d2');
          PRAGMA user_version=2;
        """)
    with pytest.raises(RuntimeError, match="run-dataset relationship is inconsistent"):
        initialize_database(str(path))
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT project_id FROM runs WHERE id='r1'").fetchone()[0] == "p1"
        assert "owner_user_id" not in [row[1] for row in db.execute("PRAGMA table_info(projects)")]


def test_backup_restores_complete_database(tmp_path):
    source, backup = tmp_path / "source.db", tmp_path / "backup.db"
    initialize_database(str(source))
    with sqlite3.connect(source) as db:
        db.execute("INSERT INTO projects (id,name,description,created_at,last_opened_at) VALUES ('p', 'Project', 'd', 't', 't')")
    backup_database(source, backup)
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT name FROM projects WHERE id='p'").fetchone()[0] == "Project"
        assert db.execute("PRAGMA user_version").fetchone()[0] == 3


def test_backup_rejects_same_source_and_destination(tmp_path):
    path = tmp_path / "db.sqlite"
    initialize_database(str(path))
    with pytest.raises(ValueError):
        backup_database(path, path)
