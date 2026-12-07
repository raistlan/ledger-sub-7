from decimal import Decimal

MAX_AMOUNT = Decimal("999999.99")


def validate_amount(v: Decimal, field: str = "amount") -> Decimal:
    """Check a money amount: positive, at most MAX_AMOUNT, at most 2 decimal places.

    Raises ValueError with a message naming `field`. The messages reach API
    clients through the validation error details, so keep their wording stable.
    """
    if v <= 0:
        raise ValueError(f"{field} must be positive")
    if v > MAX_AMOUNT:
        raise ValueError(f"{field} cannot exceed {MAX_AMOUNT}")
    exp = v.as_tuple().exponent
    if not isinstance(exp, int) or exp < -2:
        raise ValueError(f"{field} cannot have more than 2 decimal places")
    return v
