# Feature: run oxlint's type-aware rules

Date: 2026-12-19
Status: **approved** (owner, 2026-12-19)

## Problem statement

`.oxlintrc.json` switches on about 15 TypeScript rules that need type
information, such as `no-floating-promises`. oxlint only runs them with
`--type-aware`, which `lint/run.mjs` didn't pass, so they never ran.

## Approach

- Use oxlint's own rules through `oxlint-tsgolint`. ast-grep can't see types, so
  custom rules would miss cases and raise false alarms.
- Turn the mode on for `frontend/` files only. The lint and hook scripts have no
  `tsconfig.json`, so they keep the untyped rules.
- `--staged` lints a temporary copy of the index. When frontend code is staged,
  the copy also gets the frontend sources and links to `node_modules` and the
  generated route types. If no checkout has `node_modules`, the commit stops.
- `--files` and `--all` skip these rules, with a notice, in a checkout without
  `frontend/node_modules` (a fresh worktree).
- Remove `baseUrl` from `frontend/tsconfig.json`: tsgolint rejects it, and
  `paths` works without it.
- Fix every finding, with no suppressions or baseline entries.

## Files affected

- `package.json`, `package-lock.json`: `oxlint-tsgolint`
- `lint/run.mjs`, `lint/tests/run.test.mjs`
- `frontend/tsconfig.json`
- `frontend/app/utils/localDate.ts`
- `frontend/app/hooks/`: `useEntryOutbox.ts`, `useDeleteEntry.ts`, `useEditEntryDialog.ts`, `useWeekRefresh.ts`
- `frontend/app/routes/`: `home.tsx`, `reports.tsx`
- `CLAUDE.md`: the frontend packages are needed for linting

## Acceptance criteria

- A floating promise in `frontend/` fails `--files`, `--staged` and `--all`.
- Lint, lint self-tests, Jest, typecheck and build pass.
