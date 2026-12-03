"""Authenticated encryption for provider credentials stored in SQLite."""
from __future__ import annotations

import base64
import os
import re
import secrets

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FORMAT_VERSION = 1
SENTINEL = b"lloom-model-credential-key-check-v1"


class CredentialKeyError(RuntimeError):
    """The configured key is absent, malformed, or does not match stored data."""


def encryption_key(value: str | None = None) -> bytes | None:
    value = os.getenv("MODEL_CREDENTIAL_ENCRYPTION_KEY") if value is None else value
    if not value:
        return None
    if re.fullmatch(r"[A-Za-z0-9_-]{43}", value) is None:
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY must be unpadded base64url encoding of exactly 32 bytes.")
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except Exception as exc:
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY must be unpadded base64url encoding of exactly 32 bytes.") from exc
    if len(raw) != 32:
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY must be unpadded base64url encoding of exactly 32 bytes.")
    canonical = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    if canonical != value.rstrip("="):
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY must be canonical base64url encoding of 32 bytes.")
    return raw


def generate_key() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).decode("ascii").rstrip("=")


def associated_data(user_id: str, context: str) -> bytes:
    return f"lloom:model-credential:v{FORMAT_VERSION}:{user_id}:{context}".encode()


def encrypt(value: str, key: bytes, user_id: str, context: str) -> tuple[bytes, bytes, int]:
    nonce = secrets.token_bytes(12)
    cipher = AESGCM(key).encrypt(nonce, value.encode(), associated_data(user_id, context))
    return cipher, nonce, FORMAT_VERSION


def decrypt(ciphertext: bytes, nonce: bytes, version: int, key: bytes, user_id: str, context: str) -> str:
    if version != FORMAT_VERSION:
        raise CredentialKeyError("Unsupported encrypted credential format.")
    try:
        return AESGCM(key).decrypt(nonce, ciphertext, associated_data(user_id, context)).decode()
    except (InvalidTag, UnicodeDecodeError) as exc:
        raise CredentialKeyError("Stored model credentials cannot be decrypted with the configured key.") from exc


def check_sentinel(key: bytes) -> tuple[bytes, bytes, int]:
    return encrypt(SENTINEL.decode(), key, "system", "key-check")


def verify_sentinel(ciphertext: bytes, nonce: bytes, version: int, key: bytes) -> None:
    if decrypt(ciphertext, nonce, version, key, "system", "key-check").encode() != SENTINEL:
        raise CredentialKeyError("MODEL_CREDENTIAL_ENCRYPTION_KEY does not match this database.")
