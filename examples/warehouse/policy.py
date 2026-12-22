"""A standalone policy for a synthetic warehouse batch."""

from datetime import datetime, timezone


# @chartmaker: warehouse.action role=parameter
WAIT_SECONDS = 72 * 3600


def has_bad_link(batch: dict) -> bool:
    bins = set(batch["bins"])
    return bool(batch["foreign"]) or any(
        not isinstance(key, str) or not key.strip() or key not in bins
        for key in batch["parcels"]
    )


# @chartmaker: warehouse.structure
def observe(batch: dict | None, stage: str) -> dict:
    if stage not in ("queue", "detail"):
        raise ValueError(f"Unknown observation stage: {stage!r}")

    bins = set(batch["bins"]) if batch is not None else set()
    parcels = batch["parcels"] if batch is not None else []
    referenced = set(parcels)
    return {
        "stage": stage,
        "observed": batch is not None,
        "has_bins": bool(bins),
        "has_parcels": bool(parcels),
        "bad_link": batch is not None and has_bad_link(batch),
        "uncovered": stage == "detail" and bool(bins - referenced),
    }


# @chartmaker: warehouse.structure
def classify(batch: dict | None, stage: str) -> str:
    facts = observe(batch, stage)
    if not facts["observed"]:
        return "unknown"
    if not facts["has_bins"] and not facts["has_parcels"]:
        return "empty"
    if facts["has_bins"] != facts["has_parcels"]:
        return "partial"
    if facts["bad_link"] or facts["uncovered"]:
        return "broken"
    return "complete"


# @chartmaker: warehouse.action
def elapsed_seconds(arrived_at: datetime, now: datetime) -> int:
    if not isinstance(arrived_at, datetime) or not isinstance(now, datetime):
        raise TypeError("Arrival and current time must be datetimes")
    if arrived_at.utcoffset() is None or now.utcoffset() is None:
        raise ValueError("Arrival and current time must be timezone-aware")

    elapsed = now.astimezone(timezone.utc) - arrived_at.astimezone(timezone.utc)
    if elapsed.days < 0:
        raise ValueError("Arrival must not be in the future")
    return elapsed.days * 86400 + elapsed.seconds


# @chartmaker: warehouse.action
def decide(state: str, elapsed: int) -> str:
    if state not in ("unknown", "empty", "partial", "broken", "complete"):
        raise ValueError(f"Unknown structure state: {state!r}")
    if isinstance(elapsed, bool) or not isinstance(elapsed, int) or elapsed < 0:
        raise ValueError("Elapsed time must be a non-negative integer in seconds")

    if state == "unknown":
        return "wait"
    if state == "complete":
        return "advance"
    if elapsed < WAIT_SECONDS:
        return "wait"
    if state == "empty":
        return "skip"
    return "review"
