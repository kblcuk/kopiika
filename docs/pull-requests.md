# Pull requests

A reviewer has the diff open. The body tells them its shape, why it is safe to believe, and how slowly to read it. It is not a prose retelling of the diff.

Adapted from Matt Pocock's `pr` skill (github.com/mattpocock/skills, MIT), whose Summary visuals come from Dex Horthy's `show-me` (github.com/humanlayer/skills, MIT).

```markdown
## Summary

<one or two sentences: the problem and what this does about it>

<the smallest visual that shows the change>

## Evidence

- **Before:** <failing test, output, screenshot>
  **After:** <passing test, output, screenshot>

## Merge Danger

**Door:** one-way | two-way: <why, in one line>
**Blast radius:** <what breaks, and for whom, if this is wrong>

## Not the obvious way

<optional: each place the code differs from what a reader would write, and why it must>

## Needs a person

<optional: each decision this PR leaves to whoever merges it>

## Left out

<optional: what was deliberately not done, and why>

Fixes KII-###
```

No preamble: the body starts at `## Summary`. Write it to a file and pass `fj pr create … --body-file <path>`: inline in double quotes, the shell runs every backticked span.

## Summary

Pick the smallest view that makes the key point clear. Usually one, sometimes two. Keep only the calls, files, props and boundaries the reviewer needs.

- Logic or an algorithm as pseudocode.
- Runtime flow as a call tree:

    ```text
    TransactionModal.handleSubmit
      store.updateTransaction
        applyOperation(transaction.update)
          db.updateTransaction
        rescheduleReminders
    ```

- UI structure as a component tree, with the state and module boundaries that matter.
- A refactor or new area as a shallow file tree with a comment per entry.
- What changed in a shape that already exists as a `diff` of that shape, not of the source:

    ```diff
     applyOperation(transaction.update)
    -  ctx.transactions.find(id)
    +  db.getTransaction(id)
       db.updateTransaction
    ```

- A table when the change maps one set onto another (old route to new, CSV column to schema column).

Prefer text trees to Mermaid: they read the same on Codeberg, in Linear and in a terminal.

## Evidence

A before and an after, never a claim. "Tests pass" and "CI is green" are claims.

- **Visual change:** before and after screenshots from a simulator or device, iOS and Android when they render differently. Nothing renders differently: say so in one line.
- **Behaviour change:** the exact test that failed without the change and passes with it, named by `path` and test name, its assertion as pseudocode. Say how you know it fails without the change: you ran it before the fix, or reverted the fix and watched it fail (`docs/testing.md`, **A test names the bug it catches**).
- **Native-only behaviour** (gestures, lifecycle, drag-and-drop): the Detox spec that ran, and on which platform. CI does not run Detox.
- **No test fits** (build config, release scripts, CI): the command and the output that changed, trimmed to the lines that differ.
- **Not verified:** say what and why. An honest gap beats an implied pass.

## Merge Danger

The door call tells the reviewer where to spend attention. You wrote the change, so you are the worst judge of it: when in doubt, call it one-way.

**Two-way:** reverting the commit and shipping the next build restores the old behaviour. Docs, tests, tooling, a pure UI change, logic over data whose shape does not change.

**One-way here**, because the code runs on users' phones against their only copy of the data:

- **A Drizzle migration.** It runs on every device that installs the build, and reverting the code does not roll back a user's local schema. A later build must still open a database the migration produced. Dropping, renaming or rewriting rows is one-way for that user's data.
- **A change to the op format or `applyOperation` semantics** (`src/sync/apply-operation.ts`). Every write and the CSV restore go through it today, and once household sync ships (`docs/sync-design.md`) devices on an older build replay the ops this build writes.
- **A change to the CSV export or import format.** Users' existing backup files must still import; a file this build writes may be imported by an older one.
- **Scheduled local notifications.** A wrong reminder already scheduled on a device fires even after a fix ships, until the app reschedules it.
- **A store release.** Rolling back means a new build through review, and users who installed the bad one keep it until they update.

**Blast radius** names the surface, not a feeling: one screen, every transaction write, app launch and hydration, the CSV restore path, household sync, reminders. Add the consequence when it is not obvious (a crash on launch, a wrong balance, a lost edit).

## Not the obvious way

A reviewer reads each line against the version they would have written, and so does `/simplify`, which pushes the code toward it. Where that version is the bug, say so before they reach the line. One item per place: the `path:line`, the obvious version, and what breaks it that the diff cannot show, with its evidence. The causes are usually outside the code: Hermes, expo-sqlite blocking the JS thread, an RNGH or Reanimated quirk, iOS-only routing behaviour, the seeded system entity.

The line carries the same constraint as a comment (AGENTS.md, **A comment says what the code cannot**); this list is what the reviewer reads first.

This is not a review log. A finding `/simplify` or `/code-review` raised and you fixed describes a version the reviewer never sees, so it does not appear. A finding you rejected because its fix is the obvious version belongs here; one you agree with and left goes under **Needs a person**. Leave the heading out when the diff reads the way anyone would write it, which is most PRs.

## Needs a person

A decision the PR leaves open: a finding you agree is real but did not fix, a default someone should confirm, a follow-up that needs its own ticket. One item per decision: what was found, why this PR does not settle it, and what there is to decide. Leave the heading out when nothing is open.

## The last line

`Fixes KII-###` for each ticket the PR finishes, `Refs KII-###` for one it only advances.
