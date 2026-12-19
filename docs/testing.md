# Testing

Kopiika's tests should protect product behavior and domain rules with the cheapest layer that fully exercises the risk. Prefer fast deterministic coverage for pure rules, and reserve Detox for behavior that only a simulator or device can prove.

## Test Layers

| Layer                       | Use for                                                                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun unit tests              | SQLite helpers, store transitions, selectors, import/export parsing, recurrence, reservation math, validation rules, formatting, notification logic, app prefs                                |
| Jest component/screen tests | Route screens and React Native component behavior, including transaction modal flows, entity editing, reservations, allocation charts, History, Summary, Settings, and the "What's New" modal |
| Detox E2E tests             | Device-only journeys: launch, quick-add, drag-and-drop, refund picker, reservation flow, blocked drag, persistence across relaunch, and History edit/delete                                   |

See [../README.md](../README.md#development-commands) for the commands that run each layer.

## Placement

- Put Bun tests near the code they cover in `src/**/__tests__/*.test.ts`.
- Put component tests in nearby `src/components/__tests__/*.test.tsx` folders.
- Put route-level tests in `app/**/__tests__/*.test.tsx`.
- Put Detox specs in `e2e/tests/*.test.ts`.
- Keep shared Detox helpers and test IDs in `e2e/support/`.

## Choosing A Layer

1. If behavior is a pure function, write a unit test.
2. If behavior depends on store or database state, write a store/db test.
3. If behavior depends on rendered React components but not native gestures or app lifecycle, write a component or screen test.
4. If behavior requires native gestures, native modal timing, cross-screen app lifecycle, persistence across relaunch, platform quirks, or deep-link fixture seeding, use Detox.

Do not add E2E tests for validation matrices, picker filtering, balance math, modal state, or simple rendering. Those belong lower in the stack.

## Guardrails

- Test behavior and domain rules before exact classes, view props, internal call counts, or prop plumbing.
- Keep regression coverage for balances, reservations, overspending visibility, History filters, import validation, recurrence, confirmation, reminders, and release-sensitive flows.
- Add a focused regression test when fixing a bug if the behavior can be exercised reasonably.
- Keep E2E coverage small and high-signal. Prefer one representative journey over repeating every entity-type combination.

## A test names the bug it catches

Before writing a test, name the bug it would catch. A test that can only go red when someone changes the value on purpose restates the code, and every deliberate edit then needs a second.

- **Do not restate a value**: a constant compared to its own literal, a label or icon map `toEqual` a copy of itself, a colour copied out of the theme. If the value matters, test what depends on it: the validation it triggers, the bound it must stay under.
- **Do not assert markup**: class names, NativeWind styles, element order, wrapper views, snapshots. Assert roles, accessible names, visible text, test IDs, or the state an interaction leaves (the row in the DB, the balance on screen).
- **These look similar and are wanted:** a drift test comparing two copies of one fact maintained apart (`src/utils/__tests__/csv-schema-coverage.test.ts`, the CSV spec against the Drizzle schema); an invariant over constants (ordering, uniqueness, completeness of a registry); a round-trip test that drives real data through export and import.
- **Mutation-check a test that is green on its first run.** Break the production line it names, watch it go red, restore the line. A test written after its code has never been seen failing, and one that stays green against the broken line asserts nothing.
- **A fix for a behaviour bug ships with the test that failed without it.** When no test can catch the bug (styling, copy, an asset, native behaviour Jest mocks away), the PR body says so in one line.
- **A test file past ~1000 lines does not grow** (AGENTS.md, **Keeping it lean**): add the new test to a sibling file split along an existing `describe` seam.

## E2E Details

Read [../e2e/README.md](../e2e/README.md) before adding or changing Detox tests. It contains the full testing-level matrix, test ID rules, fixture seeding details, synchronization notes, device configuration, platform-specific drag guidance, the delta-vs-absolute-amount rule for shared sessions, and single-file / single-test commands (including the `mise run e2e:ios` wrapper).
