"""pytest plugin for scripts/infra-test.sh: exact per-test timings and the warning count.

pytest's own --durations output rounds to 10 ms, too coarse for a median-relative
rule when most tests take a few ms. This plugin records report.duration for each
phase (setup / call / teardown) and counts recorded warnings, then writes JSON to
the path in L7_TIMINGS_OUT:

    {"tests": [{"id": nodeid, "setup": s, "call": s, "teardown": s}, ...],
     "warnings": n}

Loaded with:  PYTHONPATH=.githooks/lib pytest -p l7_pytest_timings
Does nothing when L7_TIMINGS_OUT is unset.
"""
import json
import os

_tests = {}
_warnings = 0


def pytest_runtest_logreport(report):
    entry = _tests.setdefault(report.nodeid, {"id": report.nodeid, "setup": 0.0, "call": 0.0, "teardown": 0.0})
    entry[report.when] = report.duration


def pytest_warning_recorded(warning_message, when, nodeid, location):
    global _warnings
    _warnings += 1


def pytest_sessionfinish(session, exitstatus):
    out = os.environ.get("L7_TIMINGS_OUT")
    if not out:
        return
    with open(out, "w") as f:
        json.dump({"tests": list(_tests.values()), "warnings": _warnings}, f)
