# anva-Co-ERP — Project Rules

Stack: React + Vite + Tailwind + Supabase (Postgres RPC, RLS). Tests: `node --test tests/*.test.js`. Build: `npx vite build`.

Principle: invoke the skill that matches the task before starting work. Direct user instructions override skills.

## 0. User preferences (highest priority)
- User writes Thai. Reply in Thai. Caveman + ponytail style: terse, answer first, end with what was skipped or unverified.
- NEVER commit, push, merge, or open PRs. The user does all git. Build, then list changed files. (Never `git rm` a file the user did not ask to remove.)
- Ask before any DB write. Supabase CLI writes need `--yes`; ask first.
- Supabase projects (name the target one before any SQL or CLI command):
  - `uvtwigedoqnjevamcvre`: dev. The local app (`.env`) uses it; `dev_schema.sql` is its dump.
  - `nlcqwnarugheqhlbipfr`: preview on Cloudflare. The CLI is linked to it, so `supabase db push` hits preview, not dev.
  - `kfvsncpylebtmmdqidty`: production. Never write to it without an explicit yes for that change.
  - Rollout order: dev, preview, then production (back up first). RPC 404 = wrong project or schema not reloaded.
- Report outcomes faithfully: say plainly what was not run in a browser or against the DB.
- `HANDOFF.md` is a scratch file. Do not commit it.
- Write specs and design docs (`docs/superpowers/specs/`) in English. Chat replies stay in Thai.

## 1. Before any task
1. Read the real structure before editing: `anthropic-skills:accurate-file-reader`; `graphify:graphify` if `graphify-out/` exists.
2. Never edit a file you have not read. Never guess import or export names.
3. Unfamiliar area: `pstack:how` and `pstack:why`. Unclear request: `pstack:in-your-own-words`, `pstack:sharpen`.
4. No matching skill: `find-skills` before improvising.
5. New work or changed behavior: `superpowers:brainstorming` first, then plan.

## 2. Task type to skill sequence

| Task | Sequence |
|---|---|
| New feature | `superpowers:brainstorming` -> `pstack:architect` -> `superpowers:writing-plans` -> `caveman:lean-build` -> `superpowers:test-driven-development` |
| Large or multi-part change | `pstack:figure-it-out` + `pstack:show-me-your-work` |
| Competing designs | `pstack:arena` or `pstack:principle-exhaust-the-design-space` |
| Bug fix | `superpowers:systematic-debugging` (or `caveman:investigate-first`) -> `pstack:principle-fix-root-causes` -> `caveman:surgical-patch`; regression test via `pstack:tdd` |
| Refactor | `caveman:safe-refactor`; delete dead code first |
| Schema / API / data change | `caveman:migration` + `anthropic-skills:erp-workflow-guard`; migrate callers, then delete legacy; keep operations idempotent |
| UI screens | `anthropic-skills:erp-ui-builder` + `anthropic-skills:modern-erp-design` (+ `ui-ux-pro-max:ui-ux-pro-max` for new designs) |
| Parallel independent work | `superpowers:dispatching-parallel-agents` or `pstack:swarm` |
| Stateful logic | `pstack:principle-model-the-domain`; `pstack:statechart` |
| Docs, README, PR text | `pstack:technical-writing`, then `pstack:unslop` |
| Sales doc chain (QT/BL/INV/CN), new RPC, cancel/void | `erp-sales-doc-chain-gotchas` |

## 3. ERP-specific rules
- Changes touching linked modules (Stock, GR/RI, PO/PR, Accounting, Project Budget, Supabase) must pass `erp-workflow-guard` before and after.
- UI: lists, forms, status badges, money/quantity formats stay uniform. Reuse existing components (`src/components/common`, `SearchableSelect`, `CurrencyInput`, `StatusBadge`, etc.). Do not invent styles.
- Layout: build or compact every page with `docs/superpowers/specs/2026-12-21-compact-layout-template.md` (reference page: `HRDashboard.jsx`).
- New form, feature or filter: read that spec's "Action form" section first and reuse `src/pages/store/StoreFormParts.jsx`, so size, color and font stay the same everywhere.
- The user prefers the OLD expense look (`ExpensesPage` + `ExpenseFormModal`) on the new RPC backend. Do not swap the main page for the new EXP UI without asking.
- Expense data goes through RPC wrappers in `src/lib/expensesApi.js` (`createExpense/updateExpense/cancelExpense/payExpense/cancelExpensePayment`). No new direct inserts into `expenses` / `expense_items` for RPC docs (`is_legacy=false`).
- Money paths: journal entries must balance; roll back the JV on failure (`rollbackJv`); keep `isPaid` / `payStatusById` logic intact.
- Validate at boundaries (forms, Supabase, external APIs); trust internal types.

## 4. Migrations
- Files in `supabase/migrations/NNN_*.sql`. Applied numbers are never renumbered or edited (057-061 are live on dev). New work takes the next free number.
- Never `CREATE TABLE` a table another migration already owns (the `expense_items` clash). Check columns on the live schema first.
- RLS: no `USING (true)` on new tables. Scope by role (admin / accounting / management).
- Apply as one `begin; ... commit;` in the SQL Editor when the CLI is unauthorized. Check that tables an `ALTER` targets exist first.
- After schema change, remind the user to reload the PostgREST schema.

## 5. Merge and React gotchas (seen in this repo)
- After merging branches, check hook order: a `useEffect` or value used before its `const` is declared crashes with "Cannot access 'X' before initialization" (TDZ). Keep derived consts (`searchParams.get(...)`) above effects that use them.
- Both branches may define the same table, route, or component with different columns or props. Diff them before keeping either side.
- A passing `vite build` does not prove runtime correctness. Say so; ask the user to open the page and report console errors.

## 6. Coding principles
- Smallest complete change. Reuse what exists. No new dependency or abstraction unless asked.
- Fix a bug once at the root; grep every caller before editing.
- Non-trivial new logic gets at least one small test asserting observable behavior.
- Small units, each ending in a verifiable state.
- Mark shortcuts: `shortcut: <limit>, <when to upgrade>`.
- Do not delete or shorten comments you were not asked to change. Remove stale comments only via `pstack:no-comments`.
- Same mistake corrected twice: encode it in structure (lint, type, test) via `pstack:correct`.

## 7. Before delivery
1. `superpowers:verification-before-completion`: run `npx vite build` and `node --test tests/*.test.js`; read the output before claiming done.
2. `pstack:blast-radius` on the change.
3. `/code-review` and `/simplify`. Auth or sensitive data: `/security-review`.
4. Large or risky changes: `pstack:interrogate` or `superpowers:requesting-code-review`.
5. Performance claims: `pstack:benchmark-checklist`.
6. Final message: changed files list, what was verified, what was not (browser, DB), known risks.

## 8. Git and safety
- Use `superpowers:using-git-worktrees` for isolated feature work.
- Never commit secrets (`.env`, credentials, `.claude/settings.local.json`).
- Confirm before irreversible actions (data deletion, production migrations).

## 9. Context and handoff
- Route bulk reading to subagents; keep summaries in the main thread.
- Resume: read `HANDOFF.md` / `pstack:recall`. Long or looping session: `/claude-mem:handoff`.
- After a session with lessons: `pstack:reflect`, `session-retrospective`.
