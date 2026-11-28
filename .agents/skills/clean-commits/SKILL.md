---
name: clean-commits
description: Plan and make small, atomic, well-described git commits while implementing a feature or refactor. Use whenever writing or changing code in this repo, committing, or preparing a branch / pull request.
---

# Clean Commits

Goal: a history a teammate can read top to bottom, review commit by commit, bisect and revert safely.

## 1. Before writing code: make a commit plan

1. Run `git status` and `git log --oneline -10`. If the working tree is dirty, stop and ask.
2. Create a branch from an up-to-date main: `git switch -c <type>/<short-topic>`
   (e.g. `feat/blueprint-svg-rules`). Never commit directly to `main`.
3. Write a numbered commit plan and show it to the user before coding. Each entry:
   `<type>(<scope>): <subject>` + one line on what changes and how it is verified.
4. Order the plan so every step builds on the previous one:
   prep/refactor (no behaviour change) → new structures/schemas → features one at a time
   → tests (or together with their feature) → docs → regenerated artifacts last.

## 2. Rules for each commit

- **One logical change per commit.** If the subject needs "and", split it.
- **Every commit builds and passes tests.** Run the project's lint and tests before each commit.
- **Size guideline:** aim for under ~300 changed lines, generated files not counted. Bigger is fine
  only for a pure mechanical change (rename, move, formatting).
- **Keep mechanical and behavioural changes apart.** Renames, file moves and reformatting get their own
  commit with no logic changes, so reviewers can skip them.
- **Generated output gets its own commit** (rendered SVGs, dashboards, lockfiles, snapshots):
  `chore: regenerate site/device SVGs`.
- **Commit as you go.** Finish a step, verify, commit, then start the next. Don't build everything
  first and try to split it afterwards. Interactive staging (`git add -p`) isn't available, so
  splitting after the fact is unreliable.
- **Stage explicitly:** `git add <paths>`, never `git add -A` / `git add .` blindly. Before committing,
  check `git diff --staged --stat` and `git diff --staged`. Nothing unrelated, no debug prints,
  no commented-out code, no secrets, no `.env`, no large binaries.

## 3. Commit message format (Conventional Commits)

```
<type>(<scope>): <imperative subject, max 72 chars, no period>

<body: WHY the change was made and anything non-obvious about HOW.
Wrap at 72 chars. Mention trade-offs, follow-ups, breaking changes.>

Refs: #<issue> (if any)
```

Types: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `style`, `build`, `ci`, `chore`.
Scope = module or area (`svg`, `scene`, `verdict`, `i18n`, `dashboard`).

Good: `fix(svg): anchor pad label to pad element instead of service zone`
Bad: `update stuff`, `fixes`, `WIP`, `feat: add rules and fix labels and regenerate`

## 4. Fixing earlier commits (only before pushing)

- Small correction to an earlier unpushed commit: `git commit --fixup <sha>`, then
  `GIT_SEQUENCE_EDITOR=: git rebase -i --autosquash <base-branch>` (non-interactive).
- Never rewrite history that is already pushed or shared. Never `push --force` without asking
  the user first. Use `--force-with-lease` if the user approves.

## 5. When finished

1. Run the full test suite once more.
2. Show `git log --oneline <base-branch>..HEAD` and compare it to the plan. Explain any deviation.
3. Draft a PR description: what & why, the commit list, how to test, screenshots of visual output
   if relevant, known limitations.
4. Don't push or open a PR until the user says so.

## 6. Stop and ask when

- the working tree has changes you didn't make
- one step turns out to need changes across unrelated areas, so the plan needs re-splitting
- tests fail for reasons outside the current step
- a step would delete files, change public interfaces, or touch CI/secrets
