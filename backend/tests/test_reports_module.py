"""Unit tests for app.modules.reports. No database: entries are built in memory."""
import uuid
from datetime import date
from decimal import Decimal

import pytest

from app.models import Entry
from app.modules.reports import (
    MAX_DATE_RANGE_DAYS,
    InvalidReportRange,
    build_summary,
    serialize_entry,
    summarize,
    validate_range,
)

SUN, MON = 0, 1


def entry(amount: str, type_: str, day: str, memo: str | None = None) -> Entry:
    return Entry(
        id=uuid.uuid4(),
        budget_id=uuid.uuid4(),
        amount=Decimal(amount),
        type=type_,
        date=date.fromisoformat(day),
        memo=memo,
    )


# ── validate_range ──────────────────────────────────────────────


def test_range_end_before_start_rejected():
    with pytest.raises(InvalidReportRange, match="end must be >= start"):
        validate_range(date(2026, 12, 6), date(2026, 12, 5))


def test_range_same_day_accepted():
    validate_range(date(2026, 12, 6), date(2026, 12, 6))


def test_range_at_limit_accepted_and_one_over_rejected():
    start = date(2026, 1, 1)
    validate_range(start, date.fromordinal(start.toordinal() + MAX_DATE_RANGE_DAYS))
    with pytest.raises(InvalidReportRange, match=f"cannot exceed {MAX_DATE_RANGE_DAYS} days"):
        validate_range(start, date.fromordinal(start.toordinal() + MAX_DATE_RANGE_DAYS + 1))


def test_max_range_is_400_days():
    assert MAX_DATE_RANGE_DAYS == 400


# ── summarize ───────────────────────────────────────────────────


def test_summarize_empty():
    assert summarize([]) == {"total_spent": 0.0, "total_credits": 0.0, "net_spent": 0.0}


def test_summarize_mixed():
    entries = [
        entry("10.00", "expense", "2026-12-01"),
        entry("20.50", "expense", "2026-12-02"),
        entry("5.25", "credit", "2026-12-03"),
    ]
    assert summarize(entries) == {"total_spent": 30.5, "total_credits": 5.25, "net_spent": 25.25}


def test_summarize_net_can_go_negative():
    entries = [entry("5.00", "expense", "2026-12-01"), entry("8.00", "credit", "2026-12-01")]
    assert summarize(entries)["net_spent"] == -3.0


def test_summarize_sums_decimals_exactly():
    # 0.1 + 0.2 is 0.30000000000000004 in floats; amounts are Decimals, so it's exact.
    entries = [entry("0.10", "expense", "2026-12-01"), entry("0.20", "expense", "2026-12-01")]
    assert summarize(entries)["total_spent"] == 0.3


# ── serialize_entry ─────────────────────────────────────────────


def test_serialize_entry_shape():
    e = entry("12.34", "credit", "2026-12-06", "refund")
    assert serialize_entry(e) == {
        "id": str(e.id),
        "amount": 12.34,
        "type": "credit",
        "memo": "refund",
        "date": "2026-12-06",
    }


# ── build_summary ───────────────────────────────────────────────


def test_build_summary_flat_keeps_entry_order():
    entries = [
        entry("1.00", "expense", "2026-12-01"),
        entry("2.00", "credit", "2026-11-01"),  # out of date order on purpose: order is the query's job
    ]
    data = build_summary(entries, date(2026, 11, 1), date(2026, 12, 31), None, SUN)
    assert list(data) == ["total_spent", "total_credits", "net_spent", "start", "end", "entries"]
    assert [x["id"] for x in data["entries"]] == [str(e.id) for e in entries]
    assert data["start"] == "2026-11-01" and data["end"] == "2026-12-31"
    assert "weeks" not in data


def test_build_summary_by_week_with_monday_start():
    sun_before = entry("1.00", "expense", "2026-11-29")  # Sunday: belongs to the week of Mon 11-23
    mon = entry("2.00", "expense", "2026-11-30")
    sun = entry("4.00", "credit", "2026-12-06")  # Sunday: last day of the week of Mon 11-30
    data = build_summary([sun_before, mon, sun], date(2026, 11, 1), date(2026, 12, 31), "week", MON)

    assert list(data) == ["total_spent", "total_credits", "net_spent", "start", "end", "weeks"]
    assert "entries" not in data
    assert [(w["week_start"], w["week_end"]) for w in data["weeks"]] == [
        ("2026-11-23", "2026-11-29"),
        ("2026-11-30", "2026-12-06"),
    ]
    first, second = data["weeks"]
    assert list(first) == ["week_start", "week_end", "entries", "total_spent", "total_credits", "net_spent"]
    assert [x["id"] for x in first["entries"]] == [str(sun_before.id)]
    assert [x["id"] for x in second["entries"]] == [str(mon.id), str(sun.id)]
    assert (second["total_spent"], second["total_credits"], second["net_spent"]) == (2.0, 4.0, -2.0)
    assert (data["total_spent"], data["total_credits"], data["net_spent"]) == (3.0, 4.0, -1.0)


def test_build_summary_by_week_sorts_weeks_ascending():
    late = entry("1.00", "expense", "2026-12-20")
    early = entry("1.00", "expense", "2026-11-02")
    data = build_summary([late, early], date(2026, 11, 1), date(2026, 12, 31), "week", SUN)
    assert [w["week_start"] for w in data["weeks"]] == ["2026-11-01", "2026-12-20"]


def test_build_summary_by_week_empty():
    data = build_summary([], date(2026, 11, 1), date(2026, 11, 30), "week", SUN)
    assert data["weeks"] == []
    assert data["total_spent"] == 0.0


def test_build_summary_by_month_ignores_week_start_day():
    last_nov = entry("1.00", "expense", "2026-11-30")
    first_dec = entry("2.00", "expense", "2026-12-01")
    last_dec = entry("4.00", "credit", "2026-12-31")
    data = build_summary([last_nov, first_dec, last_dec], date(2026, 1, 1), date(2026, 12, 31), "month", MON)

    assert list(data) == ["total_spent", "total_credits", "net_spent", "start", "end", "months"]
    assert [(m["month_start"], m["month_end"]) for m in data["months"]] == [
        ("2026-11-01", "2026-11-30"),
        ("2026-12-01", "2026-12-31"),
    ]
    november, december = data["months"]
    assert list(november) == ["month_start", "month_end", "entries", "total_spent", "total_credits", "net_spent"]
    assert [x["id"] for x in december["entries"]] == [str(first_dec.id), str(last_dec.id)]
    assert (december["total_spent"], december["total_credits"], december["net_spent"]) == (2.0, 4.0, -2.0)
    assert november["net_spent"] + december["net_spent"] == data["net_spent"]


def test_build_summary_by_month_keeps_years_apart_and_sorts():
    late = entry("1.00", "expense", "2027-01-05")
    early = entry("1.00", "expense", "2026-01-05")
    data = build_summary([late, early], date(2026, 1, 1), date(2027, 1, 31), "month", SUN)
    assert [m["month_start"] for m in data["months"]] == ["2026-01-01", "2027-01-01"]


def test_build_summary_by_month_empty():
    data = build_summary([], date(2026, 1, 1), date(2026, 12, 31), "month", SUN)
    assert data["months"] == []
