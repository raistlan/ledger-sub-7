"""Unit tests for app.utils.month."""
from datetime import date

import pytest

from app.utils.month import get_month_end, get_month_start


@pytest.mark.parametrize(
    "day, start, end",
    [
        (date(2026, 12, 1), date(2026, 12, 1), date(2026, 12, 31)),
        (date(2026, 12, 31), date(2026, 12, 1), date(2026, 12, 31)),
        (date(2026, 4, 15), date(2026, 4, 1), date(2026, 4, 30)),
        (date(2027, 2, 10), date(2027, 2, 1), date(2027, 2, 28)),
        (date(2028, 2, 10), date(2028, 2, 1), date(2028, 2, 29)),  # leap year
    ],
)
def test_month_bounds(day, start, end):
    assert get_month_start(day) == start
    assert get_month_end(day) == end
