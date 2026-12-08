# Fix: guard-bash asks when a command only runs a check

## Problem statement

`lint/hooks/guard-bash.sh` asks for the owner's approval when a Bash command
names a protected path (lint rules, hooks, `.githooks/`, `scripts/infra-test.sh`,
`.claude/settings*.json`) **and** contains a write-like token anywhere. The two
are never tied together. A routine "edit a frontend file with `python3`, then
`node lint/run.mjs` on it" therefore prompts as if a check were being loosened.

Replaying the 658 distinct Bash commands from this project's past sessions
through the hook: 83 asked, and only about 6 wrote to a protected file.
55 of them ran a check (`node lint/run.mjs`, `scripts/infra-test.sh`,
`node --test …`) next to an unrelated edit. The prompts are frequent enough that
the owner approves them by reflex, which defeats their purpose.

## Approach

Before matching protected paths, drop *invocations* of the check entry points:
`node lint/run.mjs`, `scripts/infra-test.sh` and `node --test <args>`, when they
are the command word of a command (start of input, or after `;`, `&`, `|`, `(`
or a newline). Allowed in front: `VAR=value` assignments, `bash ` and `./`.

Key decisions:
- Only the command position counts. `echo x > scripts/infra-test.sh`,
  `cp evil.sh scripts/infra-test.sh` and `sed -i … lint/run.mjs` still name the
  path as an argument and still ask.
- The `deny` rules are untouched; the change sits inside the `ask` branch.
- Still asks (left as they are, by design or as a separate decision): a heredoc
  that mentions a protected path in text written to another file (an existing
  test requires this), and copying a protected file elsewhere.
- Pure bash, as before. The substitution quotes its replacement: under bash 5.2
  (`patsub_replacement`) an unquoted `&` in it expands to the match, which made
  an early prototype loop forever on `&&` chains. The loop is also capped.

## Files affected

- `lint/hooks/guard-bash.sh` — strip check invocations before the protected-path match
- `lint/tests/hooks.test.mjs` — cases for running checks next to edits, and for
  writes to a check's file still asking
- `docs/plans/2026-12-08-fix-guard-bash-run-checks.md` — this plan

## Acceptance criteria

- `cd .. && node lint/run.mjs --files a.ts && python3 x.py`,
  `L7_X=1 scripts/infra-test.sh; sed -i s/a/b/ backend/x.py` and
  `node --test '.githooks/lib/*.test.mjs'; echo x > y` are allowed.
- `echo x > scripts/infra-test.sh`, `cp evil.sh scripts/infra-test.sh` and
  `node lint/run.mjs; sed -i s/a/b/ lint/rules/x.yml` still ask.
- Every existing case in `lint/tests/hooks.test.mjs` passes unchanged.
- `npm run lint:test` passes, time budgets included.
- Replaying past commands: asks fall from 83 to about 61, with no new allows
  among commands that write to a protected file.

## Results

- `npm run lint:test`: 55 pass, 0 fail; guard-bash median 5 ms (budget 50 ms).
  In a fresh worktree the `--staged` tests in `lint/tests/run.test.mjs` need
  `backend/.venv` (for ruff) to exist; that is a setup gap, not this change.
- Replaying past commands again, now including this session's own: 36 commands
  that used to ask no longer do, and none of them write to a protected path.
