import json
import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from typing import Any

from app.credentials import CredentialKeyError, check_sentinel, encryption_key, encrypt, verify_sentinel

# Possible Run Statuses (the same words the frontend shows)
RUN_STATUS = (
    "Draft",
    "Pending",
    "Running",
    "Completed",
    "Failed",
    "Cancelled",
)

# Possible Job Statuses (a job is never a Draft)
JOB_STATUS = (
    "Pending",
    "Running",
    "Completed",
    "Failed",
    "Cancelled",
)

# Possible Dataset Formats
DATASET_FORMAT = (
    "CSV",
    "JSON",
)


#Functions that help us build database pipeline


#opening a new connection based of path, and choosing connection settings
def open_connection(path:str) -> sqlite3.Connection:
    """Open a SQLite connection for one request/worker operation.    
    """
    connection = sqlite3.connect(path,timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection





# this is intializing the SQLite Schema for LLOOM
# the Schema has been oranizied as (projects → datasets → runs → jobs),
# plus a single-row settings table that belongs to the whole app
def initialize_database(path: str) -> None:
    """Apply ordered schema migrations without resetting existing data."""
    connection = open_connection(path)

    try:
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version > 3:
            raise RuntimeError(f"Database schema version {version} is newer than this application supports (3).")
        if version == 0:
            # Migration 1 is the original idempotent schema. It safely adopts legacy
            # databases by creating any missing objects without altering existing rows.
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS projects (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    last_opened_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS datasets (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    format TEXT NOT NULL CHECK (format IN ('CSV', 'JSON')),
                    file_blob BLOB NOT NULL,
                    columns_json TEXT NOT NULL DEFAULT '[]',
                    text_columns_json TEXT NOT NULL DEFAULT '[]',
                    row_count INTEGER NOT NULL DEFAULT 0,
                    sample_rows_json TEXT NOT NULL DEFAULT '[]',
                    id_column TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                );

                CREATE TABLE IF NOT EXISTS runs (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    dataset_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    config_json TEXT NOT NULL DEFAULT '{}',
                    status TEXT NOT NULL CHECK (
                        status IN (
                            'Draft',
                            'Pending',
                            'Running',
                            'Completed',
                            'Failed',
                            'Cancelled'
                        )
                    ),
                    params_json TEXT NOT NULL DEFAULT '{}',
                    generation_estimate_json TEXT,
                    score_estimate_json TEXT,
                    cost_so_far REAL NOT NULL DEFAULT 0,
                    concept_count INTEGER,
                    elapsed_seconds REAL NOT NULL DEFAULT 0,
                    session_pickle BLOB,
                    previous_status TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id),
                    FOREIGN KEY (dataset_id) REFERENCES datasets(id)
                );

                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    run_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK (
                        status IN (
                            'Pending',
                            'Running',
                            'Completed',
                            'Failed',
                            'Cancelled'
                        )
                    ),
                    cancel_requested INTEGER NOT NULL DEFAULT 0,
                    step TEXT,
                    done INTEGER NOT NULL DEFAULT 0,
                    total INTEGER NOT NULL DEFAULT 0,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (run_id) REFERENCES runs(id)
                );

                -- One row only: id is always 1, so a second row is rejected
                CREATE TABLE IF NOT EXISTS settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    provider TEXT NOT NULL,
                    model TEXT NOT NULL,
                    api_key TEXT NOT NULL DEFAULT ''
                );

                CREATE INDEX IF NOT EXISTS projects_last_opened_at_idx
                    ON projects(last_opened_at DESC);

                CREATE INDEX IF NOT EXISTS datasets_project_id_idx
                    ON datasets(project_id);

                CREATE INDEX IF NOT EXISTS runs_project_id_idx
                    ON runs(project_id);

                CREATE INDEX IF NOT EXISTS runs_dataset_id_idx
                    ON runs(dataset_id);

                CREATE INDEX IF NOT EXISTS jobs_run_id_idx
                    ON jobs(run_id);

                PRAGMA user_version = 1;
                """
            )
            connection.commit()
            version = 1

        if version == 1:
            # Migration 2 adds authentication records only. Existing analysis data and
            # the global settings row remain untouched and unowned until W3.
            connection.executescript(
                """
                BEGIN IMMEDIATE;
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    identity_provider TEXT NOT NULL CHECK (identity_provider IN ('google', 'development')),
                    provider_sub TEXT NOT NULL,
                    email TEXT,
                    email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
                    name TEXT,
                    picture_url TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    UNIQUE (identity_provider, provider_sub)
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    csrf_token_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id);
                CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);
                CREATE TABLE IF NOT EXISTS oauth_transactions (
                    state_hash TEXT PRIMARY KEY,
                    return_to TEXT NOT NULL,
                    flow_type TEXT NOT NULL CHECK (flow_type IN ('google', 'development')),
                    expires_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS oauth_transactions_expires_at_idx
                    ON oauth_transactions(expires_at);
                PRAGMA user_version = 2;
                COMMIT;
                """
            )
            version = 2
        if version == 2:
            # Detect malformed legacy relationships before adding the enforcement
            # triggers. Nothing is rewritten or deleted if the check fails.
            inconsistent = connection.execute("""SELECT 'dataset-project' AS relation, d.id AS id FROM datasets d
                    LEFT JOIN projects p ON p.id=d.project_id WHERE p.id IS NULL
                UNION ALL SELECT 'run-project', r.id FROM runs r LEFT JOIN projects p ON p.id=r.project_id WHERE p.id IS NULL
                UNION ALL SELECT 'run-dataset', r.id FROM runs r LEFT JOIN datasets d ON d.id=r.dataset_id
                    WHERE d.id IS NULL OR r.project_id != d.project_id
                UNION ALL SELECT 'job-run', j.id FROM jobs j LEFT JOIN runs r ON r.id=j.run_id WHERE r.id IS NULL
                LIMIT 1""").fetchone()
            if inconsistent:
                raise RuntimeError(f"Migration 3 stopped: legacy {inconsistent['relation']} relationship is inconsistent (record {inconsistent['id']}). Repair this relationship explicitly before retrying.")
            key = encryption_key()
            legacy = connection.execute("SELECT provider, model, api_key FROM settings WHERE id=1").fetchone()
            if legacy is not None and key is None:
                raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY is required to migrate legacy model settings.")
            connection.execute("BEGIN IMMEDIATE")
            try:
                connection.execute("ALTER TABLE projects ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT")
                connection.execute("CREATE INDEX projects_owner_last_opened_idx ON projects(owner_user_id, last_opened_at DESC)")
                connection.execute("""CREATE TABLE user_model_settings (
                    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                    provider TEXT NOT NULL, model TEXT NOT NULL,
                    api_key_ciphertext BLOB NOT NULL, api_key_nonce BLOB NOT NULL,
                    format_version INTEGER NOT NULL
                )""")
                connection.execute("""CREATE TABLE legacy_model_credentials (
                    id INTEGER PRIMARY KEY CHECK(id=1), provider TEXT NOT NULL, model TEXT NOT NULL,
                    api_key_ciphertext BLOB NOT NULL, api_key_nonce BLOB NOT NULL,
                    format_version INTEGER NOT NULL
                )""")
                connection.execute("""CREATE TABLE credential_key_check (
                    id INTEGER PRIMARY KEY CHECK(id=1), ciphertext BLOB NOT NULL,
                    nonce BLOB NOT NULL, format_version INTEGER NOT NULL
                )""")
                # Composite association integrity is enforced for all future writes.
                connection.execute("""CREATE TRIGGER runs_dataset_project_insert BEFORE INSERT ON runs
                    WHEN NOT EXISTS (SELECT 1 FROM datasets d WHERE d.id=NEW.dataset_id AND d.project_id=NEW.project_id)
                    BEGIN SELECT RAISE(ABORT, 'run dataset must belong to the same project'); END""")
                connection.execute("""CREATE TRIGGER runs_dataset_project_update BEFORE UPDATE OF dataset_id, project_id ON runs
                    WHEN NOT EXISTS (SELECT 1 FROM datasets d WHERE d.id=NEW.dataset_id AND d.project_id=NEW.project_id)
                    BEGIN SELECT RAISE(ABORT, 'run dataset must belong to the same project'); END""")
                connection.execute("""CREATE TRIGGER datasets_project_update BEFORE UPDATE OF project_id ON datasets
                    WHEN EXISTS (SELECT 1 FROM runs r WHERE r.dataset_id=OLD.id AND r.project_id != NEW.project_id)
                    BEGIN SELECT RAISE(ABORT, 'dataset project change would split a run association'); END""")
                if legacy is not None:
                    cipher, nonce, fmt = encrypt(legacy["api_key"], key, "legacy", "provider-api-key")
                    connection.execute("INSERT INTO legacy_model_credentials VALUES (1,?,?,?,?,?)",
                                       (legacy["provider"], legacy["model"], cipher, nonce, fmt))
                    check_cipher, check_nonce, check_fmt = check_sentinel(key)
                    connection.execute("INSERT INTO credential_key_check VALUES (1,?,?,?)", (check_cipher, check_nonce, check_fmt))
                connection.execute("DROP TABLE settings")
                connection.execute("PRAGMA user_version=3")
                connection.commit()
            except Exception:
                connection.rollback()
                raise
            version = 3
        if version == 3:
            key = encryption_key()
            encrypted = connection.execute("SELECT 1 FROM user_model_settings UNION ALL SELECT 1 FROM legacy_model_credentials LIMIT 1").fetchone()
            sentinel = connection.execute("SELECT ciphertext, nonce, format_version FROM credential_key_check WHERE id=1").fetchone()
            if encrypted and key is None:
                raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY is required while encrypted model credentials exist.")
            if encrypted and sentinel is None:
                raise CredentialKeyError("Encrypted model credentials are missing their key-check record.")
            if sentinel is not None:
                if key is None:
                    raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY is required to open this database.")
                verify_sentinel(sentinel["ciphertext"], sentinel["nonce"], sentinel["format_version"], key)
        if version != 3:
            raise RuntimeError(f"Database migration stopped at unsupported schema version {version}.")
    finally:
        connection.close()



# Opens a connection from a path: commits if the block succeeds, rolls back if it
# raises, and always closes. Routes and the background worker both use it:
#   with transaction(path) as connection:
# The commit happens when the block ends, so a route that returns after the block
# has already saved its changes before the client gets the response.
@contextmanager
def transaction(path: str, *, immediate: bool = False) -> Generator[sqlite3.Connection, None, None]:
    connection = open_connection(path)

    try:
        if immediate:
            connection.execute("BEGIN IMMEDIATE")
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()




#Adding info to the projects table, updating the database when commit() is called
def create_project(
    connection: sqlite3.Connection,
    *,# says the other parameters must be passed by the keywords
    project_id: str,
    name: str,
    description: str,
    created_at: str,
    last_opened_at: str,
    owner_user_id: str | None = None,
) -> None:
    connection.execute(
        """
        INSERT INTO projects (
            id, name, description, created_at, last_opened_at, owner_user_id
        )
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (project_id, name, description, created_at, last_opened_at, owner_user_id),
    )



# looks up a single project ID then returns it if it exists, None other wise
def get_project(connection: sqlite3.Connection, project_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM projects WHERE id = ?",
        (project_id,),).fetchone()  


def list_projects(connection: sqlite3.Connection) -> list[sqlite3.Row]:
    return connection.execute(
        "SELECT * FROM projects ORDER BY last_opened_at DESC"
    ).fetchall()

def list_projects_for_user(connection: sqlite3.Connection, user_id: str) -> list[sqlite3.Row]:
    return connection.execute("SELECT * FROM projects WHERE owner_user_id=? ORDER BY last_opened_at DESC", (user_id,)).fetchall()

def get_owned_project(connection: sqlite3.Connection, project_id: str, user_id: str) -> sqlite3.Row | None:
    return connection.execute("SELECT * FROM projects WHERE id=? AND owner_user_id=?", (project_id, user_id)).fetchone()


def user_exists(connection: sqlite3.Connection, user_id: str) -> bool:
    return connection.execute("SELECT 1 FROM users WHERE id=?", (user_id,)).fetchone() is not None


def user_has_active_work(connection: sqlite3.Connection, user_id: str) -> bool:
    return connection.execute(
        """SELECT 1 FROM projects p
        JOIN runs r ON r.project_id=p.id
        LEFT JOIN jobs j ON j.run_id=r.id
        WHERE p.owner_user_id=?
          AND (r.status IN ('Pending','Running') OR j.status IN ('Pending','Running'))
        LIMIT 1""",
        (user_id,),
    ).fetchone() is not None


def delete_user_records(connection: sqlite3.Connection, user_id: str) -> None:
    """Delete one account and all application data in FK order.

    Shared encryption metadata and legacy credential quarantine are application-wide
    and deliberately remain untouched.
    """
    connection.execute(
        "DELETE FROM jobs WHERE run_id IN (SELECT r.id FROM runs r JOIN projects p ON p.id=r.project_id WHERE p.owner_user_id=?)",
        (user_id,),
    )
    connection.execute(
        "DELETE FROM runs WHERE project_id IN (SELECT id FROM projects WHERE owner_user_id=?)",
        (user_id,),
    )
    connection.execute(
        "DELETE FROM datasets WHERE project_id IN (SELECT id FROM projects WHERE owner_user_id=?)",
        (user_id,),
    )
    connection.execute("DELETE FROM projects WHERE owner_user_id=?", (user_id,))
    connection.execute("DELETE FROM user_model_settings WHERE user_id=?", (user_id,))
    connection.execute("DELETE FROM sessions WHERE user_id=?", (user_id,))
    connection.execute("DELETE FROM users WHERE id=?", (user_id,))


def update_project_metadata(
    connection: sqlite3.Connection,
    *,
    project_id: str,
    name: str,
    description: str,
) -> None:
    connection.execute(
        "UPDATE projects SET name=?, description=? WHERE id=?",
        (name, description, project_id),
    )


def project_has_active_work(connection: sqlite3.Connection, project_id: str) -> bool:
    return connection.execute(
        """SELECT 1 FROM runs r
        LEFT JOIN jobs j ON j.run_id=r.id
        WHERE r.project_id=? AND (r.status IN ('Pending','Running') OR j.status IN ('Pending','Running'))
        LIMIT 1""",
        (project_id,),
    ).fetchone() is not None


def delete_project_records(connection: sqlite3.Connection, project_id: str) -> None:
    """Delete application-owned project rows in foreign-key order.

    Dataset bytes and saved analysis sessions are stored in datasets/runs, while
    jobs are related to runs. User accounts, sessions, and model settings are not
    part of this operation.
    """
    connection.execute(
        "DELETE FROM jobs WHERE run_id IN (SELECT id FROM runs WHERE project_id=?)",
        (project_id,),
    )
    connection.execute("DELETE FROM runs WHERE project_id=?", (project_id,))
    connection.execute("DELETE FROM datasets WHERE project_id=?", (project_id,))
    connection.execute("DELETE FROM projects WHERE id=?", (project_id,))

def get_owned_run(connection: sqlite3.Connection, run_id: str, user_id: str) -> sqlite3.Row | None:
    return connection.execute("""SELECT r.* FROM runs r JOIN projects p ON p.id=r.project_id
        WHERE r.id=? AND p.owner_user_id=?""", (run_id, user_id)).fetchone()

def run_has_active_work(connection: sqlite3.Connection, run_id: str) -> bool:
    return connection.execute("""SELECT 1 FROM runs r LEFT JOIN jobs j ON j.run_id=r.id
        WHERE r.id=? AND (r.status IN ('Pending','Running') OR j.status IN ('Pending','Running')) LIMIT 1""",
        (run_id,)).fetchone() is not None

def delete_run_records(connection: sqlite3.Connection, run_id: str) -> None:
    """Remove a run's job history and serialized result/session in FK order."""
    connection.execute("DELETE FROM jobs WHERE run_id=?", (run_id,))
    connection.execute("DELETE FROM runs WHERE id=?", (run_id,))

def get_owned_job(connection: sqlite3.Connection, job_id: str, user_id: str) -> sqlite3.Row | None:
    return connection.execute("""SELECT j.* FROM jobs j JOIN runs r ON r.id=j.run_id
        JOIN projects p ON p.id=r.project_id WHERE j.id=? AND p.owner_user_id=?""", (job_id, user_id)).fetchone()

def get_project_owner_for_run(connection: sqlite3.Connection, run_id: str) -> str | None:
    row = connection.execute("SELECT p.owner_user_id FROM runs r JOIN projects p ON p.id=r.project_id WHERE r.id=?", (run_id,)).fetchone()
    return row[0] if row else None


def get_user_model_settings(connection: sqlite3.Connection, user_id: str, key: bytes | None) -> dict | None:
    row = connection.execute("SELECT * FROM user_model_settings WHERE user_id=?", (user_id,)).fetchone()
    if row is None:
        return None
    if key is None:
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY is required while encrypted model credentials exist.")
    from app.credentials import decrypt
    return {"provider": row["provider"], "model": row["model"],
            "api_key": decrypt(row["api_key_ciphertext"], row["api_key_nonce"], row["format_version"], key, user_id, "provider-api-key")}


def save_user_model_settings(connection: sqlite3.Connection, user_id: str, provider: str, model: str, api_key: str, key: bytes) -> None:
    from app.credentials import check_sentinel, encrypt, verify_sentinel
    sentinel = connection.execute("SELECT ciphertext, nonce, format_version FROM credential_key_check WHERE id=1").fetchone()
    if sentinel is None:
        if connection.execute("SELECT 1 FROM user_model_settings UNION ALL SELECT 1 FROM legacy_model_credentials LIMIT 1").fetchone():
            raise CredentialKeyError("Encrypted model credentials are missing their key-check record.")
        cipher, nonce, fmt = check_sentinel(key)
        connection.execute("INSERT INTO credential_key_check VALUES (1,?,?,?)", (cipher, nonce, fmt))
    else:
        verify_sentinel(sentinel["ciphertext"], sentinel["nonce"], sentinel["format_version"], key)
    cipher, nonce, fmt = encrypt(api_key, key, user_id, "provider-api-key")
    connection.execute("""INSERT INTO user_model_settings VALUES (?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET provider=excluded.provider, model=excluded.model,
        api_key_ciphertext=excluded.api_key_ciphertext, api_key_nonce=excluded.api_key_nonce,
        format_version=excluded.format_version""", (user_id, provider, model, cipher, nonce, fmt))

def update_project_last_opened(connection: sqlite3.Connection,*,
    project_id: str,
    last_opened_at: str,
) -> None:
    connection.execute(
        "UPDATE projects SET last_opened_at = ? WHERE id = ?",
        (last_opened_at, project_id),
    )



#Now the Dataset functions,


def create_dataset(
    connection: sqlite3.Connection,
    *,
    dataset_id: str,
    project_id: str,
    name: str,
    format: str,
    file_blob: bytes,
    columns: list[str],
    text_columns: list[str],
    row_count: int,
    sample_rows: list[dict[str, Any]],
    id_column: str | None,
    created_at: str,
) -> None:
    connection.execute(
        """
        INSERT INTO datasets (
            id,
            project_id,
            name,
            format,
            file_blob,
            columns_json,
            text_columns_json,
            row_count,
            sample_rows_json,
            id_column,
            created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            dataset_id,
            project_id,
            name,
            format,
            file_blob,
            json.dumps(columns),
            json.dumps(text_columns),
            row_count,
            json.dumps(sample_rows),
            id_column,
            created_at,
        ),
    )


def get_dataset(connection: sqlite3.Connection, dataset_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM datasets WHERE id = ?",
        (dataset_id,),
    ).fetchone()


# Creates a list of the datasets used by specified project
def list_datasets_for_project(connection: sqlite3.Connection,project_id: str,) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT * FROM datasets
        WHERE project_id = ?
        ORDER BY created_at DESC
        """,
        (project_id,),).fetchall()


def dataset_is_referenced_by_run(connection: sqlite3.Connection, dataset_id: str) -> bool:
    return connection.execute(
        "SELECT 1 FROM runs WHERE dataset_id=? LIMIT 1", (dataset_id,)
    ).fetchone() is not None


def delete_dataset(connection: sqlite3.Connection, *, project_id: str, dataset_id: str) -> None:
    connection.execute(
        "DELETE FROM datasets WHERE id=? AND project_id=?",
        (dataset_id, project_id),
    )



# Now the Run functions 


def create_run(
    connection: sqlite3.Connection,
    *,
    run_id: str,
    project_id: str,
    dataset_id: str,
    name: str,
    config: dict[str, Any],
    status: str,
    params: dict[str, Any],
    generation_estimate: dict[str, Any] | None,
    score_estimate: dict[str, Any] | None,
    session_pickle: bytes | None,
    created_at: str,
    updated_at: str,
) -> None:
    connection.execute(
        """
        INSERT INTO runs (
            id,
            project_id,
            dataset_id,
            name,
            config_json,
            status,
            params_json,
            generation_estimate_json,
            score_estimate_json,
            session_pickle,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            project_id,
            dataset_id,
            name,
            json.dumps(config),
            status,
            json.dumps(params),
            json.dumps(generation_estimate)
            if generation_estimate is not None
            else None,
            json.dumps(score_estimate) if score_estimate is not None else None,
            session_pickle,
            created_at,
            updated_at,
        ),
    )


def get_run(connection: sqlite3.Connection, run_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM runs WHERE id = ?",
        (run_id,),
    ).fetchone()


# Creates a list of the runs used by specified project
def list_runs_for_project(connection:sqlite3.Connection,project_id:str,) -> list[sqlite3.Row]:
    return connection.execute(
        """
        SELECT * FROM runs
        WHERE project_id = ?
        ORDER BY created_at DESC
        """,
        (project_id,),).fetchall()


def update_run_status(
    connection: sqlite3.Connection,
    *,
    run_id: str,
    status: str,
    previous_status: str | None,
    updated_at: str,
) -> None:
    connection.execute(
        """
        UPDATE runs
        SET status = ?, previous_status = ?, updated_at = ?
        WHERE id = ?
        """,
        (status, previous_status, updated_at, run_id),
    )


# Moves a run to Pending, but only if it can be started (Draft, Failed or Cancelled).
# Checking and changing in ONE statement means two Start requests at the same moment
# can't both succeed: the database handles one write at a time, and the second finds
# the run already Pending. previous_status = status saves the OLD status.
# Returns True if this call claimed the run.
def claim_run(
    connection: sqlite3.Connection,
    *,
    run_id: str,
    updated_at: str,
) -> bool:
    cursor = connection.execute(
        """
        UPDATE runs
        SET previous_status = status, status = 'Pending', updated_at = ?
        WHERE id = ? AND status IN ('Draft', 'Failed', 'Cancelled')
        """,
        (updated_at, run_id),
    )
    return cursor.rowcount > 0


def update_run_state(
    connection: sqlite3.Connection,
    *,
    run_id: str,
    generation_estimate: dict[str, Any] | None,
    score_estimate: dict[str, Any] | None,
    session_pickle: bytes | None,
    cost_so_far: float | None,
    elapsed_seconds: float | None,
    updated_at: str,
    concept_count: int | None = None,
) -> None:
    # COALESCE(?, column) keeps the saved value when we pass None,
    # so a score job can save its pickle without erasing the generation estimate
    connection.execute(
        """
        UPDATE runs
        SET generation_estimate_json = COALESCE(?, generation_estimate_json),
            score_estimate_json = COALESCE(?, score_estimate_json),
            session_pickle = COALESCE(?, session_pickle),
            cost_so_far = COALESCE(?, cost_so_far),
            concept_count = COALESCE(?, concept_count),
            elapsed_seconds = COALESCE(?, elapsed_seconds),
            updated_at = ?
        WHERE id = ?
        """,
        (
            json.dumps(generation_estimate) if generation_estimate is not None else None,
            json.dumps(score_estimate) if score_estimate is not None else None,
            session_pickle,
            cost_so_far,
            concept_count,
            elapsed_seconds,
            updated_at,
            run_id,
        ),
    )


# Replaces a run's saved configuration (B7 adds the model it uses when it starts)
def update_run_config(
    connection: sqlite3.Connection,
    *,
    run_id: str,
    config: dict[str, Any],
    updated_at: str,
) -> None:
    connection.execute(
        "UPDATE runs SET config_json = ?, updated_at = ? WHERE id = ?",
        (json.dumps(config), updated_at, run_id),
    )




#Functions for JOBs
def create_job(
    connection: sqlite3.Connection,
    *,
    job_id: str,
    run_id: str,
    status: str,
    step: str | None,
    done: int,
    total: int,
    error: str | None,
    created_at: str,
    updated_at: str,
) -> None:
    connection.execute(
        """
        INSERT INTO jobs (
            id,
            run_id,
            status,
            step,
            done,
            total,
            error,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            job_id,
            run_id,
            status,
            step,
            done,
            total,
            error,
            created_at,
            updated_at,
        ),
    )


def get_job(connection: sqlite3.Connection, job_id: str) -> sqlite3.Row | None:
    return connection.execute(
        "SELECT * FROM jobs WHERE id = ?",
        (job_id,),
    ).fetchone()

# A run can have many jobs (one per attempt). The latest is the one that counts.
# rowid breaks a tie if two jobs get the same timestamp.
def get_latest_job(connection: sqlite3.Connection, run_id: str) -> sqlite3.Row | None:
    return connection.execute(
        """
        SELECT * FROM jobs
        WHERE run_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT 1
        """,
        (run_id,),
    ).fetchone()


def update_job_progress(
    connection: sqlite3.Connection,
    *,
    job_id: str,
    status: str,
    step: str | None,
    done: int,
    total: int,
    error: str | None,
    updated_at: str,
) -> None:
    connection.execute(
        """
        UPDATE jobs
        SET status = ?, step = ?, done = ?, total = ?, error = ?, updated_at = ?
        WHERE id = ?
        """,
        (status, step, done, total, error, updated_at, job_id),
    )


# The worker takes a job: Pending becomes Running. Like claim_run, the check and the
# change are one statement, so a job cancelled a moment earlier is never set back
# to Running. Returns False if the job is no longer Pending.
def start_job(
    connection: sqlite3.Connection,
    *,
    job_id: str,
    updated_at: str,
) -> bool:
    cursor = connection.execute(
        """
        UPDATE jobs
        SET status = 'Running', updated_at = ?
        WHERE id = ? AND status = 'Pending'
        """,
        (updated_at, job_id),
    )
    return cursor.rowcount > 0


# Cancelling is a request: the route sets the flag, and the worker reads it
# the next time LLooM reports progress. A job that is already finished can't
# be cancelled, so the flag is only set for Pending and Running jobs.
# Returns True if the flag was set.
def request_job_cancel(
    connection: sqlite3.Connection,
    *,
    job_id: str,
    updated_at: str,
) -> bool:
    cursor = connection.execute(
        """
        UPDATE jobs
        SET cancel_requested = 1, updated_at = ?
        WHERE id = ? AND status IN ('Pending', 'Running')
        """,
        (updated_at, job_id),
    )
    return cursor.rowcount > 0


def is_cancel_requested(connection: sqlite3.Connection, job_id: str) -> bool:
    row = connection.execute(
        "SELECT cancel_requested FROM jobs WHERE id = ?",
        (job_id,),
    ).fetchone()
    return row is not None and row["cancel_requested"] == 1


# Fails every job that was Pending or Running when the server stopped, and its run.
# Called once at startup, before any new job is submitted. At that moment no worker
# exists, so a job still marked Pending or Running can never finish.
def fail_interrupted_jobs(connection: sqlite3.Connection, *, updated_at: str) -> None:
    # Runs first: it finds its runs through the jobs, and the second statement
    # changes those jobs, so after it there would be nothing left to find.
    # In SQLite the right side of SET uses the OLD row, so previous_status = status
    # saves the status the run had (Pending or Running) before it becomes Failed.
    connection.execute(
        """
        UPDATE runs
        SET previous_status = status, status = 'Failed', updated_at = ?
        WHERE id IN (
            SELECT run_id FROM jobs WHERE status IN ('Pending', 'Running')
        )
        """,
        (updated_at,),
    )

    connection.execute(
        """
        UPDATE jobs
        SET status = 'Failed', error = 'Server restarted', updated_at = ?
        WHERE status IN ('Pending', 'Running')
        """,
        (updated_at,),
    )


# Replaces everything a Draft was built from (PATCH /runs/{id})
def update_run_draft(connection: sqlite3.Connection,*,run_id: str,dataset_id: str,name: str,config: dict[str, Any],params: dict[str, Any],
                     generation_estimate: dict[str, Any] | None,score_estimate: dict[str, Any] | None,session_pickle: bytes | None,updated_at: str,) -> None:
    connection.execute(
        """
        UPDATE runs
        SET dataset_id = ?,
            name = ?,
            config_json = ?,
            params_json = ?,
            generation_estimate_json = ?,
            score_estimate_json = ?,
            session_pickle = ?,
            updated_at = ?
        WHERE id = ?
        """,
        (
            dataset_id,
            name,
            json.dumps(config),
            json.dumps(params),
            json.dumps(generation_estimate) if generation_estimate is not None else None,
            json.dumps(score_estimate) if score_estimate is not None else None,
            session_pickle,
            updated_at,
            run_id,
        ),
    )
