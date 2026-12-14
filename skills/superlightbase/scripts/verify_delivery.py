"""Verify a raw Superlightbase delivery. Persist event['id'] before side effects."""
import hashlib
import hmac
import json
import time


def verify_delivery(raw_body, timestamp, signature, secret, *, now=None):
    """Return the signed event or raise ValueError. Use original request bytes."""
    if not isinstance(raw_body, bytes) or len(raw_body) > 262144:
        raise ValueError("Invalid payload")
    if not isinstance(timestamp, str) or not timestamp.isascii() or not timestamp.isdigit() or len(timestamp) > 12:
        raise ValueError("Invalid timestamp")
    if not isinstance(signature, str) or not signature.isascii() or len(secret) < 32:
        raise ValueError("Invalid signature or key")
    message = timestamp.encode("ascii") + b"." + raw_body
    expected = "sha256=" + hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise ValueError("Signature mismatch")
    if abs((time.time() if now is None else now) - int(timestamp)) > 300:
        raise ValueError("Stale delivery")
    event = json.loads(raw_body)
    if not isinstance(event, dict) or not event.get("id"):
        raise ValueError("Missing delivery id")
    return event
