## kopiika

Offline-first, local-first personal finance tracker. Expo/React Native, TypeScript, Drizzle ORM + expo-sqlite, Zustand, NativeWind. No bank-account linking; balances always derive from an immutable transaction log. Domain/architecture rules: `docs/architecture.md`; sync design: `docs/sync-design.md`. Tickets: Linear (KII-prefixed), via Linear MCP.

## Policy

- Rewriting your own unmerged feature branch is normal and needs no confirmation: amend, or `git commit --fixup=<sha>` then `git -c sequence.editor=: rebase -i --autosquash origin/main`, then `git push --force-with-lease`. Never rewrite `main` or someone else's branch, never bare `--force`.
- Never squash-merge — PR commits land on main as-is, so each is one logical change whose message says why. No `wip`, "address review" or "fix previous commit" commits left for the merge: fold them into the commit they fix.
- Branch names are `type/short-slug` (e.g. `fix/await-db-transactions`), never Linear-issue-id style.
- Make every change in a worktree, never in the main checkout: `git worktree add .worktrees/<slug> -b <type/slug> origin/main`, then `bun install` there. Several sessions share the main checkout, and one that switches its branch mixes its edits into yours.
- Repo is hosted on Codeberg (Forgejo) — use `fj` for PRs/issues, not `gh`.
- `docs/superpowers/` is gitignored by design — write specs there, never `git add -f` or try to commit them.

## Where things are

- Test-layer selection (unit vs component vs Detox): `docs/testing.md`, `e2e/README.md`
- Release process and command boundaries: `docs/RELEASING.md`
- Migration workflow: `drizzle/README.md` — read before touching `drizzle/`
- CI: `.forgejo/workflows/ci.yml`
- Touching check or E2E tasks? `mise.toml` and `hk.pkl` carry their own gotcha comments (parallel-check SIGTERM behavior, fish/xcpretty pipefail, hk's `check_diff` skip) — read them first.

## Running and verifying

- `bun test` (bare or with a path) runs only the unit tests: `bunfig.toml` ignores `app/`, `src/components/`, `src/hooks/` and `e2e/`. Jest component/screen tests run only via `bun run test:component`; `bun run test` runs both.
- CI runs static checks and `bun run test`, but not Detox E2E — run `bun run test:e2e:ios` / `:android` locally before merging changes touching native gestures, drag-and-drop, or app lifecycle.

## Conventions that differ from defaults

- Never call `crypto.randomUUID()` / `crypto.getRandomValues()` directly — Hermes on RN 0.83 doesn't polyfill Web Crypto; tests pass in Node but the app crashes on-device. Use `expo-crypto` (`src/utils/ids.ts`).
- Tests assert on the exact data the test itself created, never an `atIndex(0)`/"first row" shortcut — the seeded `Balance Adjustments` system entity (migration `0001`, always EUR, sorts first) breaks index-based assumptions even against a fresh DB.
- Drizzle reads through expo-sqlite are synchronous and block the JS thread — background/bulk reads need keyset paging plus idle/frame yields (see the phase-2 hydration pattern in `src/store/index.ts`, KII-144).
- Animate collapsing views via `maxHeight`, not `height` — `height` only animates the closing direction.

## Known pitfalls

- Combining `removeClippedSubviews` with per-row `GestureDetector` taps kills taps after scrolling — Jest can't catch it (RNGH is mocked). Keep it `false` on interactive lists (`app/(tabs)/history.tsx`).
- `router.replace()` from a root `_layout.tsx` effect is silently dropped on iOS — render `<Redirect>` from a child layout instead.
- The agent shell (zsh) command-substitutes backticks inside double-quoted `git commit -m` messages, silently dropping words. Use `git commit -F - <<'EOF'` (quoted delimiter), verify with `git log -1`.
- Transactions have four insert sites; the one inside `import.replace_all` in `src/sync/apply-operation.ts` is easy to miss and silently NULLs a new column on CSV restore.
- Native iOS builds: never `rm -rf ios/build` (breaks arm64 simulator builds — use `expo prebuild --clean`); Release `xcodebuild` also reuses a stale `main.jsbundle`, same fix.
- Detox: scroll-then-tap on a virtualized list races RN's render with sync disabled suite-wide — scope `device.enableSynchronization()` tightly around the scroll+tap, not globally.
- `useAnimatedStyle` must return the same style keys on every branch — a dropped key is never reset, and Jest's Reanimated mock won't catch it.

<!--
This file is loaded into every request of every session and subagent, so it holds rules
only. The story behind a rule goes in the commit or PR that adds it. Detail that one task
needs goes where that task loads it: `docs/testing.md`, `docs/pull-requests.md`, a nested
README, or the comment beside the config it explains.
-->

## Coding standards

The session writing a change holds its own lines to this. `/simplify` and `/code-review`
check a branch against it. Code the change did not touch is not the standard: older code
predates these rules, so do not match it.

### Keeping it lean

- **Prefer deleting to adding.** When a change makes code unreachable, remove it in the same
  PR: the old path, its tests, its exports. No `_legacy` copies, no commented-out blocks.
- **No abstraction with one caller.** A helper, hook, generic or wrapper component earns its
  place at the second real call site. A private step split out of a function that would
  otherwise run past a screen is the split decision below, not a helper.
- **Find the existing idiom before inventing one.** Before adding a builder, a result type,
  a store action shape or a query helper, grep for the one the neighbouring feature uses
  (`src/utils/transaction-builder.ts` is the pattern for pure builders). Two spellings of one
  idea is the cruft this repo accumulates.
- **A file past ~600 lines, or a function past a screen, is a split decision.** Make it in the
  PR description either way. "This PR adds only a few lines" is not a reason to say no: it
  was true of every PR that grew the file. **No `.ts`/`.tsx` file passes 1000 lines**, test
  files included: `bun run checks` fails (`scripts/check-file-length.ts`). Move what you
  touch into a sibling file first.
- **Point at the file that holds a fact instead of copying it.** Link `package.json`,
  `mise.toml` or the schema, not a version table or a column list.
- **Simplify what you touched.** For anything beyond a one-file fix, run `/simplify` on the
  branch before opening the PR.
- **The gates are the floor, not the goal.** `bun run checks` (oxlint, oxfmt, tsgo, knip)
  fails on lint, format, type and unused-export findings. Fix the finding, never suppress it.

### A test names the bug it catches

Before writing a test, name the bug it would catch. A test that can only go red when someone
changes the value on purpose restates the code. Details and the wanted exceptions:
`docs/testing.md`, **A test names the bug it catches**.

- **Mutation-check a test that is green on its first run.** Break the production line the
  test names, watch it go red, restore the line.
- **A fix for a behaviour bug ships with the test that failed without it.** When no test can
  catch it (styling, copy, an asset, native-only behaviour Jest mocks away), the PR says so.

### A comment says what the code cannot

A comment earns its place by saying what a reader cannot get from the code: how an outside
system behaves (Hermes, expo-sqlite, a Reanimated or RNGH quirk), a constraint that spans
files, or why the obvious version is wrong. `/simplify` pushes code toward the obvious
version, so where that version is the bug, say so.

- **State the constraint, not the story of the fix.** Present tense, as a rule that holds
  now: "the store copy is incomplete until phase-2 hydration finishes, so read from the DB",
  not "this used to read the store until we found the bug". How the bug was found belongs in
  the commit message and the PR, which `git blame` reaches.
- **No ticket ids in code**: not in a comment, a test name or a log line. The branch, commit
  and PR link the ticket. Docs and Markdown may cite tickets as evidence. `bun run checks`
  fails on a `KII-` id in a `.ts`, `.tsx`, `.js` or `.mjs` file.
- **Nothing a reader can see anyway**: the next line restated, a name or type spelled out,
  or a review round ("the fix", "correction 2") only the PR thread explains.
- Many retold fixes predate this rule. Do not match them; trim the ones in lines you touch.

## Shipping a change

- **A PR body takes the shape in `docs/pull-requests.md`**: Summary as a visual, Evidence as
  a before and after, and a Merge Danger call. Write it to a file and pass `--body-file`.
- **Before opening a PR, fold fixups into the commits they fix** (`--fixup` + autosquash,
  see Policy). The reviewer reads commits, not just the final diff.

## Docs and memory go stale

`docs/`, this file and an agent's memory describe the code as it was when written.

- **A claim about how the code behaves is a lead until you have checked it in the code**, and
  you check before it goes into a ticket, a PR body or a recommendation. When sources
  disagree, the code wins, then the more recently verified doc.
- **A shipped plan does not stay in `docs/` as a plan.** The PR that finishes it deletes it,
  or cuts it to the decisions the code cannot show.
- **Correct a wrong doc in place** when you find it, in the PR you are in.
- **Memory keeps decisions and pointers, not the code's behaviour.** Before saving a memory,
  ask whether another session would hit the same thing: if so, it goes here or in `docs/` in
  the current PR, and the memory at most points there.
