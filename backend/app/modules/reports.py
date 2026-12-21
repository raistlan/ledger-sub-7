"""Spending report logic: date-range rules, totals, and grouping entries by week or month.

Works on a list of entries the caller has already queried, so it needs no
database. Entry order is kept as given: ordering is the query's job.
"""
from collections.abc import Callable, Sequence
from datetime import date
from decimal import Decimal
from typing import Literal

from app.models import Entry
from app.utils.month import get_month_end, get_month_start
from app.utils.week import get_week_end, get_week_start

MAX_DATE_RANGE_DAYS = 400


class InvalidReportRange(ValueError):
    """The requested start/end dates aren't allowed. The message is shown to the client."""


def validate_range(start: date, end: date) -> None:
    if end < start:
        raise InvalidReportRange("end must be >= start")
    if (end - start).days > MAX_DATE_RANGE_DAYS:
        raise InvalidReportRange(f"Date range cannot exceed {MAX_DATE_RANGE_DAYS} days")


def summarize(entries: Sequence[Entry]) -> dict:
    total_spent = sum((e.amount for e in entries if e.type == "expense"), Decimal(0))
    total_credits = sum((e.amount for e in entries if e.type == "credit"), Decimal(0))
    return {
        "total_spent": float(round(total_spent, 2)),
        "total_credits": float(round(total_credits, 2)),
        "net_spent": float(round(total_spent - total_credits, 2)),
    }


def serialize_entry(entry: Entry) -> dict:
    return {
        "id": str(entry.id),
        "amount": float(entry.amount),
        "type": entry.type,
        "memo": entry.memo,
        "date": entry.date.isoformat(),
    }


def group_entries(
    entries: Sequence[Entry],
    unit: Literal["week", "month"],
    start_of: Callable[[date], date],
    end_of: Callable[[date], date],
) -> list[dict]:
    """One summary per period that has entries, oldest first."""
    groups: dict[date, list[Entry]] = {}
    for entry in entries:
        groups.setdefault(start_of(entry.date), []).append(entry)

    return [
        {
            f"{unit}_start": start.isoformat(),
            f"{unit}_end": end_of(start).isoformat(),
            "entries": [serialize_entry(e) for e in group],
            **summarize(group),
        }
        for start, group in sorted(groups.items())
    ]


def build_summary(
    entries: Sequence[Entry],
    start: date,
    end: date,
    group_by: Literal["week", "month"] | None,
    week_start_day: int,
) -> dict:
    """The report payload: overall totals, plus every entry, or entries grouped by week or month."""
    data = {**summarize(entries), "start": start.isoformat(), "end": end.isoformat()}

    if group_by == "week":
        data["weeks"] = group_entries(
            entries,
            "week",
            lambda d: get_week_start(d, week_start_day),
            lambda d: get_week_end(d, week_start_day),
        )
    elif group_by == "month":
        data["months"] = group_entries(entries, "month", get_month_start, get_month_end)
    else:
        data["entries"] = [serialize_entry(e) for e in entries]
    return data
