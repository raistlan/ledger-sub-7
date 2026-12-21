from calendar import monthrange
from datetime import date


def get_month_start(d: date) -> date:
    return d.replace(day=1)


def get_month_end(d: date) -> date:
    return d.replace(day=monthrange(d.year, d.month)[1])
