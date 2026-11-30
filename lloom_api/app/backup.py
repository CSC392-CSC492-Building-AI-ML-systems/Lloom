"""Consistent SQLite online backups for operational scripts."""
from pathlib import Path
import sqlite3


def backup_database(source: str | Path, destination: str | Path) -> None:
    """Create a transactionally consistent backup without copying a live DB file."""
    source_path, destination_path = Path(source), Path(destination)
    if source_path.resolve() == destination_path.resolve():
        raise ValueError("Backup destination must differ from the source database.")
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(source_path) as src, sqlite3.connect(destination_path) as dst:
        src.backup(dst)
