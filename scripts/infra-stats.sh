#!/usr/bin/env bash
# Report over the infra-test run history: firing rate, phase times (warm and
# cold), slowest tests, warning count over time. Report-only.
# History: $(git rev-parse --git-common-dir)/l7-infra/history.jsonl (local, never committed).
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/.githooks/lib/infra-stats.mjs"
