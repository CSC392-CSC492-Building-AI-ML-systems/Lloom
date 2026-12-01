# Account Settings (W7)

## API contracts

All mutations require an authenticated application session, an exact configured `Origin`,
and the session-bound CSRF cookie already used by other unsafe requests.

- `GET /auth/me` returns read-only identity metadata, including `identityProvider`, name,
  email, Google email-verification status and picture URL. It never returns OAuth tokens.
- `GET /settings/models` reports the effective provider/model, `hasKey`, and
  `credentialSource` (`saved`, `development`, or `none`). It never returns a credential.
- `DELETE /settings/models` returns 204 and idempotently removes only the authenticated
  user's encrypted model-settings row. Projects, datasets, runs, saved results, sessions,
  and the shared credential-key sentinel remain. Developer environment configuration remains
  available only to the explicitly enabled local-development account. Hosted Google users
  remain unconfigured and cannot fall back to operator credentials. An execution that already
  resolved its provider configuration/client continues; a later execution resolves the current
  settings. Removing a saved key from LLooM does not revoke that key with its provider.
- `DELETE /auth/account` returns 204 and clears the application session and CSRF cookies.
  It transactionally removes the user's sessions, encrypted model settings, projects, datasets,
  runs, jobs, saved results, and user row. It returns 409 if any owned run or job is Pending or
  Running. No other user's resources, global encryption metadata, or quarantined legacy
  credentials are removed.

## Re-registration and deletion limits

Google identity is keyed by provider subject (`sub`), not email. A later successful sign-in
with the same Google subject may provision a new local user row with a new internal ID. The new
account is empty; deleted application resources and credentials are not restored. Existing
session tokens remain bound to their original user ID and are revoked when that account is
deleted.

Deletion removes rows from the live SQLite database. It does not guarantee forensic erasure
from freed pages, WAL files, filesystem snapshots, or previously created backups. Copies in
historical backups remain until those backups expire or are explicitly removed under the
applicable backup-retention policy. Deleting a saved API key in LLooM also does not revoke it
at the provider; rotate/revoke it there if that is required.
