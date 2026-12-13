"""Password hashing with bcrypt; both functions block, so call them through ``run_blocking``."""

import bcrypt

from src.utils.constants import BCRYPT_ROUNDS

# bcrypt raises on input over 72 bytes, while passwords may be 128 characters.
BCRYPT_MAX_BYTES = 72


def hash_password(password: str) -> str:
    """Hash a plain-text password with bcrypt."""
    digest = bcrypt.hashpw(
        password.encode("utf-8")[:BCRYPT_MAX_BYTES],
        bcrypt.gensalt(rounds=BCRYPT_ROUNDS),
    )
    return digest.decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Check a plain-text password against a bcrypt hash; a malformed hash is a mismatch."""
    try:
        return bcrypt.checkpw(
            password.encode("utf-8")[:BCRYPT_MAX_BYTES],
            password_hash.encode("utf-8"),
        )
    except ValueError:
        # A malformed stored hash reads as a wrong password, not a crash.
        return False
