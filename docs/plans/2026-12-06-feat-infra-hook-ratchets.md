# Feat: ratchets, history and drift checks for the infra-test hook

Builds on `2026-12-06-feat-infra-test-commit-hook.md`, which is implemented but not yet committed. That plan's port-ownership check and fixed compose project `l7-test` stay as built.

## Problem statement

The infra-test pre-commit hook is fast today: about 4.5 s warm, about 6 s cold, running 110 tests plus the migration check. Nothing keeps it that way, and nothing protects the setup that makes it correct:

- **Runtime drift.** Slow tests, slower container start-up and heavier migrations would each make it slower over time. Agents and people respond to a slow commit hook by committing less often, which breaks Rule 5.
- **Test quality drift.** The suite already prints 24 warnings (23 httpx cookie deprecations and 1 pytest-asyncio). New ones would go unnoticed.
- **Config drift.** The hook is correct only while a handful of settings stay true: PG 18, port 5434, tmpfs, project `l7-test`, the localhost-only guard. An edit that reverts any of them could point tests at the wrong database. The `.env` templates can also drift from the settings the app actually reads, so a new setup gets wired up wrong.
- **Collisions.** Every clone and worktree shares one `db-test` container. Two runs at once would drop each other's databases mid-run.

## Approach

### 1. Run history (local, kept by count, not time)

The owner works on this project in bursts, with gaps of days or weeks. A time window would be empty at the start of every burst, and the speed checks would never have a baseline. History is therefore **kept by count, not age**.

- **Where:** each run appends one JSON line to `$(git rev-parse --git-common-dir)/l7-infra/history.jsonl`.
  - It's a local file, never committed. Because it's inside `.git/`, no `.gitignore` entry is needed and it can't be staged by accident.
  - It lives in the git *common* dir, so every worktree of the clone writes to the same file. A gitignored file in each worktree would split the history into thin per-worktree logs.
- **What a line holds:**
  - timestamp, worktree path, branch;
  - `trigger`: `hook-fired`, `hook-skipped` or `manual`;
  - `start`: `cold` (the container was created in this run) or `warm` (it was reused);
  - the number of matched paths;
  - phase times: config, lock wait, start, migrations, fixture setup, tests;
  - test count and the pytest warning count;
  - the median test call time, plus the 10 slowest test call times;
  - the outcome.
- **Writes are cheap.** `hook-skipped` runs also append a line, for the firing rate, and it stays well inside the 100 ms no-match budget.
- **Pruning:** keep the last **50 fired-or-manual runs** and the last **200 skipped runs**; drop the oldest on each write. That's a few hundred KB at most.
- **Cold and warm runs keep separate baselines.** In bursty use, the first run of every burst is cold, and comparing it against warm runs would look like a regression.
- **`scripts/infra-stats.sh` prints, over the retained runs:**
  - the firing rate (fired / total commits over the last 200);
  - median and p90 time per phase, split cold and warm;
  - the median test call time and the slowest tests;
  - the warning count over time.

  It's report-only.

### 2. Ratchets

| What | Kind | Rule |
|---|---|---|
| pytest warning count | **deterministic ratchet** | A check named `pytest-warnings` in the **shared** `lint/baseline.json`, keyed `backend` (currently 23). It uses the lint runner's ratchet, `lint/lib/ratchet.mjs`, so there is one baseline, one set of protections and one owner-only growth path (`L7_BASELINE_GROW=1`). The infra script reports its warning count to the ratchet. A rise fails the run; a drop lowers the count and re-stages the file. |
| setup overhead (start + migrations + fixture setup) | **sustained-regression check** | Compares against the median of retained runs **of the same start kind** (cold vs cold, warm vs warm). Fails only when this run **and** the previous 2 same-kind runs each exceed `1.5 × median + 0.5 s`. A single slow run never fails a commit. |
| median test call time | **sustained-regression check** | Same rule. The median tracks the typical test, so adding tests doesn't count as a regression. |
| **one test hogging the run** | **outlier rule, every run** | Fails when any test's `call` time is **> 20 × the run's median call time and > 100 ms**. It's measured against the median, not the mean, so a hog can't hide by inflating the average. Example: 1 test in 1000 taking 60% of the time is about 1500× the median, so it's caught, even though the mean per test barely moves. The rule scales with the suite: no fixed percentage share that would loosen as tests are added. |
| **a few tests hogging the run** | **concentration rule, every run** | Once the suite has 20 or more tests, the slowest 5% of tests may take at most 50% of total call time. This catches a cluster of moderately slow tests that individually stay under the outlier bar. |
| any single test | **hard ceiling** | Fails if any test's call time is over 1 s, whatever the medians say. |

- **Measuring tests** (revised 2026-12-07):
  - Use the `l7_pytest_timings` plugin (`.githooks/lib/`), which records `report.duration` for each phase. pytest's own `--durations` rounds to 10 ms, so the median of these tests shows as 0.00.
  - Only `call` time counts for the per-test rules, so a session fixture doesn't count against whichever test happens to run first.
  - Setup and teardown time is summed into the "fixture setup" phase and checked as overhead.
- **The outlier rule's reference is the median of tests that take ≥ 1 ms** (revised 2026-12-07). More than half the suite is pure unit tests at about 0.08 ms. Against the median of all tests, every database test is a 1000× "outlier". Among the ≥ 1 ms tests, which are the database tests, the slowest is 2–3× their median.
- **Thresholds** (20×, 100 ms, 5%/50%) are first guesses. The implementer measures the real distribution and adjusts them before landing, recording the numbers in Results. The suite must pass as it stands.
- **Not enough history** (fewer than 5 retained runs of that start kind): the sustained checks are skipped, with a one-line notice. The outlier, concentration and ceiling rules need no history, so they always run.
- **Speed checks don't ratchet.** They compare against a rolling median, so the bar improves on its own as the suite gets faster, and nothing needs to be stored or protected.
- **Protected files.** Nothing new to protect. The shared baseline is already guarded, and `.githooks/**` and `scripts/infra-test.sh` are already protected by the lint guards.

### 3. Config drift checks

**Where they run** (revised 2026-12-07). A new `.githooks/pre-commit.d/20-config` runs on **every** commit, reading the **staged** content. It only runs the checks the commit touches:
- the env-template checks when a template, `app/config.py`, `alembic/env.py` or a `frontend/app` file is staged;
- the compose pins when `docker-compose.yml` or `scripts/infra-test.sh` is staged;
- the Neon check on every staged file.

The original plan put these checks only in `scripts/infra-test.sh`. But a frontend commit that reads a new `process.env.X` would never trigger the infra hook, and making that hook fire on frontend paths would run the backend tests on every frontend commit. `scripts/infra-test.sh` still runs the same checks as its first phase, `config`, when it's run by hand. In the hook, `20-config` has already run them. They need no Docker daemon and fail fast.

- **Resolved compose config.** Read it from `docker compose -p l7-test --profile test config --format json`, which handles YAML without adding a dependency. Then pin:
  - the `db-test` image major version is 18;
  - the published port is 5434, mapped to 5432;
  - data is on tmpfs, with no named volumes;
  - the service is under the profile `test`;
  - `POSTGRES_DB` is `l7_test`.
- **Script and compose agree.** The port and project name in `infra-test.sh` match the compose values.
- **The localhost guard is still there.** It's called on every URL before Docker is touched. This is checked by a test that runs the script with a non-local URL and expects it to refuse, not by grepping for the function.
- **`.env` templates match the code.** Both templates already exist and are tracked.
  - **Backend:** the keys in `backend/.env.example` must equal the fields of the pydantic `Settings` class in `app/config.py`, plus any `os.environ` reads in `alembic/env.py`. Missing or extra keys fail. This matters because `extra="ignore"` makes Settings silently drop unknown keys.
  - **Frontend:** the keys in `frontend/.env.example` must equal the `process.env.X` names read under `frontend/app/`, minus runtime-provided names (`NODE_ENV`).
  - **Drift that exists today; fix it in the same commit as the check:**
    - `backend/.env.example` has `GOOGLE_REDIRECT_URI`. Settings doesn't declare it and nothing in the backend reads it; the frontend owns that variable. Remove it from the backend template.
    - `frontend/.env.example` is missing `BACKEND_URL`, which `lib/api.server.ts` reads. Add it, with the localhost default `CLAUDE.md` documents.
- **No Neon hostnames in tracked files.** The check matches a Neon endpoint host (`ep-<id>.<region>…neon.tech`), not the bare word, so docs can still say "Neon".
- **How the warning ratchet fits the lint runner** (added 2026-12-07):
  - `lint/run.mjs` learns that `pytest-warnings` is a known check fed by the infra script, so its orphan self-check doesn't flag it.
  - Seeding the current count is baseline growth, so the **owner** runs it once: `L7_BASELINE_GROW=1 scripts/infra-test.sh`.
  - In the hook, a lowered count is written and staged. A manual run only reports, except when seeding.
- **History for skipped commits** is appended by the hook in plain bash, to stay inside the 100 ms budget. Pruning happens on the next full run.

### 4. Collision lock

- **The lock:** `flock` on `${XDG_RUNTIME_DIR:-/tmp}/l7-infra-test-5434.lock`. It's keyed by port, because the container is shared across the whole machine, not per clone.
- **Waiting:** a second run waits up to 60 s (`flock -w 60`). It prints the wait time, and the wait goes into the history.
- **Timing out:** it fails with `[infra-tests] Another run holds the test DB (pid <pid>, <worktree>, started <time>)`, plus a Fix line. The current holder's details live in a sidecar file next to the lock.
- **Scope:** the lock covers the start, migrations and tests phases. The config phase runs outside it.

### 5. Manifest additions

Add these to `.githooks/infra-paths`:
- `backend/.env.example`
- `frontend/.env.example`
- `scripts/infra-stats.sh`
- `.githooks/lib/**`

## Files affected

- `scripts/infra-test.sh`: config phase, lock, history append, ratchet evaluation, warning count parsing
- `scripts/infra-stats.sh` (new)
- `.githooks/pre-commit.d/50-infra-tests`: logs `hook-skipped` runs
- `.githooks/lib/history.mjs`, `.githooks/lib/history.test.mjs` (new): append, prune, sustained-regression rule
- `.githooks/lib/l7_pytest_timings.py` (new, already written during the POC): exact per-test timings and the warning count, as JSON
- `.githooks/lib/infra-config.mjs`, `.githooks/lib/infra-config.test.mjs` (new): compose pins, script/compose agreement, env-template comparison, Neon grep
- `lint/baseline.json`: the `pytest-warnings` check, applied through `lint/lib/ratchet.mjs`; the infra script reports its count to the shared ratchet
- `backend/tests/conftest.py`, `backend/pytest.ini`, `backend/tests/test_isolation.py`: step 0, the per-test transaction fixture. The owner approved v2: one shared connection, a transaction per test. It has two hardenings:
  - `SharedConnection` reconnects if a test closes the connection. That was the one failure that cascaded; a connection killed server-side and a cancelled query both recover on their own.
  - The `next_created_at` fixture, because `now()` is constant within a test's transaction.

  pytest takes ~0.5 s (was ~1.5 s), with 119 tests and 23 warnings.
- `.githooks/infra-paths`
- `backend/.env.example`: remove the stale `GOOGLE_REDIRECT_URI`
- `frontend/.env.example`: add `BACKEND_URL`
- `CLAUDE.md`: Backend Tests section (stats script, lock behaviour); point the "Requires `backend/.env`" line at `backend/.env.example` rather than the README
- `backend/README.md`: same

## Acceptance criteria

- **Tests come first.** The `node --test '.githooks/lib/*.test.mjs'` suites exist and fail before implementation. They cover:
  - history pruning by count (51st fired run drops the oldest; old entries survive a long gap);
  - cold and warm baselines kept apart (a cold run is never compared to warm medians);
  - the sustained rule: 1 or 2 slow runs pass, 3 fail, fewer than 5 same-kind runs skip;
  - the outlier rule: 1 test at 60% of time among 1000 fails; a uniformly slower suite doesn't trip it; tests under 100 ms never trip it;
  - the concentration rule: top 5% at > 50% fails, and it's skipped below 20 tests;
  - duration parsing uses `call` lines only (a heavy session fixture doesn't flag the first test);
  - warning ratchet up, down and owner-growth;
  - each compose pin and each env-template mismatch, in both directions;
  - the Neon grep.
- **Warnings.** Adding a test that emits a new warning blocks the commit. Removing one lowers the baseline and re-stages it.
- **Timing.** Injecting a 1.2 s sleep into a test blocks the commit with the single-test budget message.
- **Simulated slow setup:**
  - two slow runs pass;
  - the third blocks;
  - a normal run afterwards passes.
- **Config.** Changing `db-test` to `postgres:16-alpine`, or its port to 5435, blocks the commit in the config phase without touching Docker.
- **Env templates.**
  - Adding a field to `Settings` without adding it to `backend/.env.example` blocks the commit, and so does the reverse.
  - Reading a new `process.env.X` in the frontend without adding it to the template blocks the commit.
  - After the two drift fixes, both templates pass.
- **Hogging.** Making one test sleep 0.5 s (under the 1 s ceiling) blocks the commit with the outlier message, which names the test and its multiple of the median.
- **Gaps between bursts.** History older than 14 days still counts as a baseline: fake the timestamps 30 days back, and the sustained checks still run.
- **Lock.** Two `scripts/infra-test.sh` runs started together from two worktrees both pass: the second waits, and its history line records the wait.
- **Timeout.** With the lock held for over 60 s, the second run fails naming the holder.
- **Stats.** `scripts/infra-stats.sh` prints the firing rate and phase medians from the real history.
- **Budgets still hold.**
  - No-match hook: under 100 ms, with the skip line logged.
  - Warm run: under 7 s, including the config phase.

## Not included

- **A coverage ratchet.** Possible, but it adds pytest-cov and run time, and CLAUDE.md deliberately sets no coverage threshold. Revisit if wanted.
- **Blocking on firing rate.** A high firing rate means lots of backend work, not a violation. Manifest growth is already gated by owner approval.

## Results (2026-12-07)

**Built:**
- **Modules,** each with `node --test` suites written first (54 tests):
  - `.githooks/lib/timing.mjs`: outlier, concentration and ceiling rules
  - `history.mjs`: append, prune by count, the sustained-regression rule
  - `infra-config.mjs`: compose pins, script/compose agreement, env templates, Neon hosts; `--index` and `--tree`
  - `infra-report.mjs`: ties a run together
  - `infra-stats.mjs`
- **Hooks and scripts:**
  - `.githooks/pre-commit.d/20-config`, which runs on every commit;
  - the lock, config phase, timing plugin and report in `scripts/infra-test.sh`;
  - history lines for skipped commits in `50-infra-tests`;
  - `scripts/infra-stats.sh`.
- `lint/run.mjs` treats `pytest-warnings` as a known external check.

**Measured on the real suite** (119 tests, warm container):
- median of all tests 0.085 ms; median DB test about 6 ms; slowest test 18.5 ms;
- outlier bar 121 ms (the 100 ms floor or 20× the median), about 6× headroom;
- the top 5% of tests take about a third of the test time;
- fixture setup and teardown 0.18 s; setup overhead (start + migrations + fixtures) 2.4 s.

The first-guess thresholds stand.

**Timings:**
- warm run 4.0 s including the config phase (budget 7 s);
- a skipped commit 22 ms, including its history line (budget 100 ms);
- `20-config` on staged templates 46 ms;
- a config failure stops the run before Docker is touched (0.3 s total).

**Acceptance checks run against the real repo:**
- **Outlier:** a temporary 0.5 s test fails as 88× the median; the concentration rule also fires.
- **Ceiling:** a 1.2 s test also trips the 1 s ceiling.
- **Config:** `postgres:16-alpine` for db-test fails in the config phase; so does a Settings field with no template key.
- **Staged mode:** with only the backend template staged, the old frontend template is still caught.
- **Lock:** of two runs started together, the second waited 3.3 s, naming the first. A lock held past the wait (set short through `L7_INFRA_LOCK_WAIT`) fails, naming the holder.
- **Env templates:** the two known drifts were found and fixed.
- **Warning ratchet and sustained checks:** covered by unit tests. The sustained checks need 5 same-kind runs before they apply.

**Found while building:**
- **Restore tracked files with `git checkout`, not a reverse `sed`.** Restoring `docker-compose.yml` that way after the PG 16 test also rewrote the dev `db` image to 18. It was caught by `git diff` and restored from git; the dev container wasn't running.
- **`git stash push -u` with paths errors on untracked pathspecs.** The stash is still saved, but the error is confusing.

**Owner step:** seed the warning count once with `L7_BASELINE_GROW=1 scripts/infra-test.sh`.
