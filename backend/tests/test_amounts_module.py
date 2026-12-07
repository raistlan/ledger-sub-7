"""Unit tests for app.modules.amounts. No database needed."""
from decimal import Decimal

import pytest

from app.modules.amounts import MAX_AMOUNT, validate_amount


@pytest.mark.parametrize("value", ["0.01", "1", "1.2", "1.20", "999999.99", "1E+2"])
def test_accepts_valid_amounts(value):
    assert validate_amount(Decimal(value)) == Decimal(value)


def test_max_amount_is_999999_99():
    assert MAX_AMOUNT == Decimal("999999.99")


@pytest.mark.parametrize(
    "value,message",
    [
        ("0", "amount must be positive"),
        ("-5", "amount must be positive"),
        ("1000000.00", "amount cannot exceed 999999.99"),
        ("1.234", "amount cannot have more than 2 decimal places"),
    ],
)
def test_rejects_invalid_amounts(value, message):
    with pytest.raises(ValueError, match=f"^{message}$"):
        validate_amount(Decimal(value))


@pytest.mark.parametrize(
    "value,message",
    [
        ("0", "weekly_amount must be positive"),
        ("1000000", "weekly_amount cannot exceed 999999.99"),
        ("0.001", "weekly_amount cannot have more than 2 decimal places"),
    ],
)
def test_field_name_appears_in_message(value, message):
    with pytest.raises(ValueError, match=f"^{message}$"):
        validate_amount(Decimal(value), "weekly_amount")
