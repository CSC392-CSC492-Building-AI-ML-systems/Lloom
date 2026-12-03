"""Local-only administrative commands for explicit W3 legacy adoption.

Always make and verify a SQLite online backup before running adoption commands.
"""
from __future__ import annotations

import argparse
import os
import sys

from app.credentials import CredentialKeyError, decrypt, encryption_key
from app.db import initialize_database, save_user_model_settings, transaction


def _confirm(expected: str, supplied: str | None) -> None:
    answer = supplied if supplied is not None else input(f"Type exactly: {expected}\n> ")
    if answer != expected:
        raise SystemExit("Confirmation did not match; no changes were made.")


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", default=os.getenv("LLOOM_DB_PATH", "lloom_api/lloom.db"))
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list", help="List unowned legacy projects and users")
    adopt = sub.add_parser("adopt-projects", help="Assign explicitly listed unowned projects to a user")
    adopt.add_argument("--user-id", required=True)
    adopt.add_argument("--project-ids", nargs="+", required=True)
    adopt.add_argument("--confirm")
    creds = sub.add_parser("adopt-credentials", help="Separately adopt quarantined legacy model credentials")
    creds.add_argument("--user-id", required=True)
    creds.add_argument("--confirm")
    args = parser.parse_args(argv)
    key = encryption_key()
    try:
        initialize_database(args.database)
    except (RuntimeError, CredentialKeyError) as exc:
        raise SystemExit(str(exc)) from None

    with transaction(args.database) as db:
        if args.command == "list":
            print("Users:")
            for row in db.execute("SELECT id, identity_provider, email FROM users ORDER BY created_at"):
                print(f"  {row['id']}  {row['identity_provider']}  {row['email'] or ''}")
            print("Unowned projects:")
            for row in db.execute("SELECT id, name FROM projects WHERE owner_user_id IS NULL ORDER BY created_at"):
                print(f"  {row['id']}  {row['name']}")
            return 0
        user = db.execute("SELECT id FROM users WHERE id=?", (args.user_id,)).fetchone()
        if user is None:
            raise SystemExit("Target user does not exist; no changes were made.")
        if args.command == "adopt-projects":
            ids = list(dict.fromkeys(args.project_ids))
            rows = db.execute(f"SELECT id, owner_user_id FROM projects WHERE id IN ({','.join('?' for _ in ids)})", ids).fetchall()
            if len(rows) != len(ids) or any(row["owner_user_id"] is not None for row in rows):
                raise SystemExit("Every project must exist and be unowned; reassignment is not allowed.")
            expected = f"BACKUP VERIFIED; ADOPT PROJECTS {args.user_id} {' '.join(ids)}"
            _confirm(expected, args.confirm)
            db.executemany("UPDATE projects SET owner_user_id=? WHERE id=? AND owner_user_id IS NULL",
                           [(args.user_id, project_id) for project_id in ids])
            print(f"Adopted {len(ids)} project(s).")
            return 0
        row = db.execute("SELECT * FROM legacy_model_credentials WHERE id=1").fetchone()
        if row is None:
            raise SystemExit("No quarantined legacy credentials are available.")
        if key is None:
            raise SystemExit("MODEL_CREDENTIAL_ENCRYPTION_KEY is required.")
        if db.execute("SELECT 1 FROM user_model_settings WHERE user_id=?", (args.user_id,)).fetchone():
            raise SystemExit("Target user already has model settings; credentials were not replaced.")
        _confirm(f"BACKUP VERIFIED; ADOPT LEGACY CREDENTIALS {args.user_id}", args.confirm)
        plaintext = decrypt(row["api_key_ciphertext"], row["api_key_nonce"], row["format_version"], key,
                            "legacy", "provider-api-key")
        save_user_model_settings(db, args.user_id, row["provider"], row["model"], plaintext, key)
        db.execute("DELETE FROM legacy_model_credentials WHERE id=1")
        print("Legacy credentials adopted for the selected user.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
