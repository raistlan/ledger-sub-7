# Feat: enforce project rules with linters, checks and hooks

## Problem statement

The rules in `CLAUDE.md` are written as prose. Nothing checks them. Agents follow them only when they remember to, and the code already has drift:

- 33 hex color literals in 12 files outside `utils/win95.ts`
- `routes/home.tsx` is 878 lines, against a ~300 line limit; `reports.tsx` and `settings.tsx` are also over
- an empty `backend/modules/` scaffold that sits next to the real `backend/app/modules/`

There is no linter, no pre-commit hook and no CI. As the project grows and more of the work is done by agents, rules need to be enforced at the moment code is written. A failure must tell the agent what to do instead.

## Approach

### Decisions (settled in discussion, 2026-12-06)

1. **Existing violations: baseline and ratchet.** Existing violations are recorded in `lint/baseline.json` as **counts per check per file**, not line numbers. A count may go down, never up. A file missing from the baseline is allowed zero violations.
2. **Only the owner grows the baseline.** Agents are blocked by default, and any bypass is loud:
   - a `deny` permission rule on edits to `lint/baseline.json`;
   - a PreToolUse guard that denies Bash commands naming the baseline, or that skip git hooks (`--no-verify`, `git commit -n`);
   - the pre-commit hook fails on growth unless `L7_BASELINE_GROW=1` is set. The failure message tells an agent to stop and ask the user.
3. **Checks stay fast.**
   - Scope to changed files: the edited file for PostToolUse, the staged files for pre-commit.
   - Use fast tools only. No type-aware linting.
   - No database or test runner in any hook.
   - A time-budget test enforces this (see Acceptance criteria).
4. **Tools: generic linters plus ast-grep for project rules.**
   - ruff (Python) and oxlint (TS, including rules-of-hooks) cover generic hygiene.
   - ast-grep YAML rules, with fixture tests, cover project-specific syntax rules.
   - Small scripts or pytest/Jest tests cover structural rules that ast-grep can't express.
5. **No rule IDs or registry.** Provenance is the git history of each check's file. Every failure prints the check's file path so `git log` is one step away. A self-check fails when the baseline names a check that doesn't exist.
6. **Where a rule lives** (now `CLAUDE.md` Rule 6). Rules that shape a design stay in `CLAUDE.md`, cut down to one sentence. Rules that are fixed in place live only in the check, whose message teaches them.
7. **No suppression comments.** `noqa`, `eslint-disable*`, `oxlint-disable*`, `ast-grep-ignore`, `@ts-ignore` and `@ts-expect-error` all fail a check. There are 0 today. Legitimate exceptions go into the check's own file scope (e.g. the hex rule excludes `win95.ts`), where they show up in git.
8. **Fixed violations lower the baseline automatically.** The pre-commit hook lowers counts, re-stages `lint/baseline.json`, and prints every change (`baseline: settings.tsx no-hex-color 8 → 5`). Counts come from **staged content, not the working tree**, so partly staged files can't lower the baseline for fixes that aren't in the commit.
9. **Changing checks: split by direction.**
   - **Creating** a new check file, with its fixtures, is free, because new checks can only tighten.
   - **Editing or deleting** an existing check, hook script, `.githooks/*` or `.claude/settings.json` prompts the owner for approval.
   - This is a PreToolUse hook that returns `ask`, not a permission rule. `Edit(...)` rules also match Write, so a rule can't tell creating a file apart from modifying one.
   - The docs confirm `ask` still prompts in auto mode.
10. **Rollout: build the infrastructure, then one rule end to end, then one rule per commit.** The hex rule goes first because it exercises every piece. Burning down the baseline (e.g. splitting `home.tsx`) is **out of scope**; each burn-down gets its own plan.

### Failure message format

Every check failure, whatever the tool, prints:

```
<file>:<line>  [<check>]  <what is wrong>
  Fix: <what to do instead>
  Rule: lint/rules/<check>.yml   (git log this file for history)
```

A ratchet failure (a count went up) adds:

```
  Baseline growth is owner-only. Fix the violation.
  If you think the rule is wrong, stop and ask the user. Do not edit the baseline or the rule.
```

### Layout

All lint tooling lives in a root `package.json`. That way the frontend lockfile and the Cloud Run builds don't change. Generate the lockfile with npm 11.21.3, the same npm as the containers.

```
package.json, package-lock.json   # @ast-grep/cli (oxlint later); scripts: lint, lint:test
sgconfig.yml                      # ast-grep config at the repo root: found by walking up; rule globs resolve from it
lint/
  rules/<check>.yml               # one file per ast-grep rule
  rule-tests/<check>-test.yml     # valid/invalid fixtures, invalid ones copied from real violations
  baseline.json                   # { "<check>": { "<path>": <count> } }; one baseline for every check, infra ones included
  run.mjs                         # runner: --files <paths> | --staged | --all [--write]; applies the ratchet
  lib/ratchet.mjs                 # pure ratchet logic (lower, grow, renames, orphans)
  lib/suppressions.mjs            # the no-suppression-comment check
  hooks/post-edit.mjs             # PostToolUse: lint the edited file, exit 2 with the message on failure
  hooks/guard-bash.sh             # PreToolUse(Bash): plain bash, for speed; deny or ask
  hooks/guard-edit.mjs            # PreToolUse(Edit|Write): deny baseline; ask on existing protected files; allow new rules/fixtures/tests
  tests/*.test.mjs                # node --test: ratchet, staged-content counting, guards, orphan check, time budget
.githooks/pre-commit              # dispatcher (built by the infra-test plan)
.githooks/pre-commit.d/10-lint    # node lint/run.mjs --staged
.claude/settings.json             # committed: hooks and permissions (deny Edit(**/lint/baseline.json))
backend/requirements-dev.txt      # ruff, later (kept out of the Docker image)
```

To turn on the git hook, each clone runs `git config core.hooksPath .githooks` once. Worktrees share the setting. Document this in `README.md` and the `CLAUDE.md` Commands section.

### Steps (one commit each, tests first)

1. `docs`: this plan and `CLAUDE.md` Rule 6.
2. `chore(backend)`: delete the empty `backend/modules/` scaffold.
3. `chore`: root `package.json` with `@ast-grep/cli`, `sgconfig.yml`, and `.gitignore` entries (`.claude/worktrees/`, `lint/.timings.log`, root `node_modules/`).
4. `feat(lint)`: runner and ratchet. Write `lint/tests/` first: growth fails, shrink lowers and prints, unknown file means zero allowed, orphan check name fails, counts come from staged content.
5. `feat(lint)`: `no-hex-color` rule, fixtures and initial baseline (35 in 12 files; the earlier grep counted lines, and missed a color inside a template string).
6. `feat(lint)`: suppression-comment ban (baseline empty).
7. `feat(lint)`: `.githooks/pre-commit.d/10-lint` (the dispatcher already exists), plus setup docs.
8. `feat(lint)`: Claude Code hooks (`post-edit`, `guard-bash`, `guard-edit`) and `.claude/settings.json`, with tests for each guard decision.
9. `test(lint)`: time-budget test, plus a duration log written by each hook.
10. `docs`: trim the Win95 Styling paragraph in `CLAUDE.md` per Rule 6; add the lint commands.

Then one commit per rule, each with its fixtures and baseline:

| Check | Kind | Violations today | `CLAUDE.md` after | Status (2026-12-07) |
|---|---|---|---|---|
| no inline `fontFamily` strings | ast-grep | 0 | remove | committed `6b92187` |
| no `new Date()` that can run on the server | ast-grep | 2 | remove | committed `5974e2a` (baseline seeded by the owner); `useLocalToday.ts` exemption removed `75116bd` |
| `app/modules/` imports no fastapi/sqlalchemy | ast-grep | 0 | keep (design) | committed `a7fe931` |
| no `% 7` week math outside `utils/week.py` | ast-grep | 0 | remove | committed `4ad191a` |
| route files ≤ 300 lines | script | 3 | keep (design) | committed `7b0365f`; counts lines over 300, baseline seeded (578, 72, 14); split plan for `home.tsx`: `2026-12-07-refactor-home-route-split.md` |
| every hook/util has a neighboring test | script | 1 (`utils/api.ts`) | remove | committed `7b0365f`; `utils/api.ts` was unused and deleted (`633dc9a`), so no baseline |
| every endpoint returns the `{data}` envelope | ast-grep (was: pytest over `app.routes`) | 0 | keep (design) | committed `24bfe69` |
| oxlint correctness + react-hooks | oxlint | 6 | n/a | findings fixed, wired in `bf4c79d` |
| ruff `E4,E7,E9,F` | ruff | 5 | n/a | findings fixed, wired in `bf4c79d` |

**Notes from building the rules:**
- **`no-server-today`** flags `new Date()` with no arguments anywhere in `frontend/app`, except inside `useEffect`/`useLayoutEffect` and in `useLocalToday.ts`. The plan's narrower scope (`*.server.ts` and loaders) would miss render code, which also runs during SSR. That's where both hits are:
  - `root.tsx:31`: `getWeekLabel()` runs in render, so the SSR label uses the server's clock;
  - `lib/api.server.ts:19`: the UTC fallback.
- **`api-envelope` is static** instead of a pytest over `app.routes`. It sees every `return` in a `@router.*` function, early returns included, without calling the endpoints. Helpers like `entry_to_dict` aren't routes, so they aren't checked.
- **oxlint (6):** 5 × `no-unused-vars`, plus `react(purity)` in `hooks/useLocalToday.ts`. That hook calls `new Date()` inside `useMemo` during render, so on SSR it also returns the server's date. That contradicts what `CLAUDE.md` says the hook is for, and it needs an owner decision before the rule's exemption for the file can stand.
- **ruff (5):**
  - 3 × E402 in `alembic/env.py`: imports after the `sys.path` setup, which is intentional;
  - E741 (`l`) in `app/main.py`;
  - an unused import in `tests/test_entries.py`.
- **`useLocalToday` (owner decision: one clock in `root.tsx`).** `root.tsx`'s existing effect is now the only place that reads the browser's clock. It writes the `localDate` cookie for loaders and sets `utils/localDate.ts` for render code. The hook reads that store through `useSyncExternalStore`: the loader's date during SSR and hydration, the browser's after. The two alternatives were rejected:
  - a `useEffect` + `setState` version fails oxlint's `react(set-state-in-effect)`;
  - exempting the hook from `no-server-today` would loosen the rule.
- **oxlint and ruff** are one check each (`oxlint`, `ruff`), counted per file, so the existing ratchet, hooks and failure format cover them. Each runs only when files of its language are in scope. All 11 existing findings were fixed instead of baselined.
- **Done:** every check in the table is built.

**Dropped (owner decision, 2026-12-07):** a `dialogPhase` vs boolean-state check. It would have to guess from variable names, and the rule shapes design, so it stays in `CLAUDE.md` only. Dropdown menus aren't dialogs; `CLAUDE.md` now says so.

## Files affected

- `CLAUDE.md`: Rule 6 (done); Win95 paragraph trimmed; lint commands and hook setup added
- `README.md`: hook setup
- `.gitignore`
- `package.json`, `package-lock.json` (new, root)
- `lint/**` (new)
- `.githooks/pre-commit` (new)
- `.claude/settings.json` (new, committed)
- `backend/requirements-dev.txt` (new, when ruff lands)
- `backend/modules/` (deleted)
- `docs/plans/2026-12-06-feat-rule-enforcement-linters.md` (this file)

## Acceptance criteria

- `npm run lint:test` passes: ast-grep fixture tests plus `node --test lint/tests/`.
- Adding a hex literal to any covered file fails the PostToolUse hook and the pre-commit hook, with the message format above.
- Fixing a baselined violation and committing lowers that count in `lint/baseline.json` automatically and prints the change. A partly staged file only lowers counts for its staged fixes.
- An agent's Edit/Write to `lint/baseline.json` is denied. A Bash command naming it is denied. `git commit --no-verify` and `git commit -n` are denied.
- An agent creating a new `lint/rules/*.yml` needs no approval. Editing an existing one prompts the owner, and so does editing a hook script or `.claude/settings.json`.
- Any suppression comment fails the check.
- Baseline entries naming a check that doesn't exist fail the self-check.
- Time budgets (median of 5 runs; the test fails above 3× the budget):
  - Bash guard: under 50 ms
  - post-edit on one file: under 1 s
  - pre-commit on 10 staged files: under 5 s
- `npm ci` in `frontend/` and the frontend Docker build are unchanged.

## Results (2026-12-07): steps 1–10 built, not yet committed

- **Tests:** `npm run lint:test` passes: 1 rule fixture suite and 37 node tests.
- **Timings,** median of 5 runs:
  - Bash guard: **2 ms** (budget 50 ms)
  - post-edit lint on one file: **58 ms** (budget 1 s)
  - pre-commit lint on 10 staged files: **47 ms** (budget 5 s)
  - `npm run lint` on the whole repo: about 0.1 s
- **End to end,** with real staged changes in a scratch clone and the `.githooks/pre-commit` dispatcher run directly:
  - a new hex color is blocked with the rule's fix and path;
  - fixing one in `home.tsx` lowers the baseline 8 → 7 and stages it;
  - a suppression comment is blocked;
  - all of the day's changes pass, with lint and infra tests together.
- **Changes from the plan:**
  - `sgconfig.yml` moved to the repo root.
  - **One baseline:** the infra plan's warning-count ratchet becomes a check in `lint/baseline.json` instead of a separate `infra-baseline.json`.
  - The guards also cover `L7_SKIP_INFRA_TESTS`, `git push --no-verify`, `core.hooksPath` changes, and `scripts/infra-test.sh`.
  - `.ts` files are parsed as TSX (`languageGlobs`), so one rule covers both.
- **Found while building:**
  - The guard was live in the session the moment `.claude/settings.json` was written. It blocked `git config core.hooksPath` even in a scratch clone (correct: it can't tell the difference), so the end-to-end test ran the dispatcher directly.
  - Its first version also denied harmless reads such as `grep hooksPath`. It now denies only setting or unsetting the value.
- **Commit messages are ignored by the guard** (fixed 2026-12-07). The guard denied a commit because its message named the baseline file. It now drops `git commit` messages before matching: `-m`/`--message` values and heredoc bodies fed to the commit. A heredoc that feeds a script is still checked, as is anything after the message.
- **Open false positive:** the Bash guard matches text and doesn't parse shell. Any other command whose text names the baseline is denied, even a read, or a script that edits a doc that mentions it. Agents can still read the baseline with the Read tool.
- **Not covered:** staging the baseline through its directory (`git add lint`) doesn't name the file. Staging isn't editing, though; edits through either tool are still blocked.
- **Known limitation:** the baseline stores counts per file, so a failure lists every violation of that rule in the file, not only the new one. The message says "allows N, found M". Showing only the new lines would mean comparing against HEAD line by line; that's a possible follow-up.
