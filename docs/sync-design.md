# Household Sync Design

## Status

Draft, 2026-05-03. This is the actionable plan for the work tracked under
[KII-96](https://linear.app/kopiika/issue/KII-96). It supersedes an earlier architecture-layering
refactor proposal; that proposal's steps are summarized and reconciled in
[Mapping Back to the Layering Proposal](#mapping-back-to-the-layering-proposal) below.

## Goals

- Two trusted household members can share selected entities and transactions across Android and iOS.
- Local-first preserved: SQLite is canonical on each device. The relay never sees readable finance
  data.
- No user accounts. Pairing happens in person via QR / short code.
- Each device keeps personal view preferences (sort order, totals inclusion, default account)
  independent of household state.
- One canonical mutation chokepoint (`applyOperation`) serves both local UI actions and inbound
  sync packets.

## Non-Goals

- No realtime presence, cursors, or chat.
- No multi-household per device in v1 (one household membership max).
- No recovery model if all paired devices are lost (clearly surfaced in UX copy).
- No backend storage of any readable domain data.
- No swap of SQLite or Drizzle. The remote is an opaque encrypted mailbox, not a relational store.

## Design Philosophy

- **Minimal magic.** Household members negotiate structure outside the app (which categories
  exist, what they mean, who tracks what). The app does not auto-merge entities, auto-share
  history, or guess intent. Every visibility/ownership change is explicit.
- **Permissive within the household, restrictive at the boundary.** All household members see
  everything in scope; access is flat. Visibility decisions happen at the entity level.
- **No income sharing.** Income entities are always private. Each household member tracks their
  own income locally; the app does not aggregate it across members.

## Architecture Overview

```
┌──────────────┐   encrypted op packets    ┌────────────────────┐
│  Device A    │ ─────────────────────────▶│ Cloudflare Worker  │
│ (SQLite +    │                           │  + Durable Object  │
│  op journal) │ ◀─────────────────────────│ (opaque mailbox)   │
└──────────────┘                           └────────────────────┘
       ▲                                              │
       │                                              ▼
       │             encrypted op packets    ┌──────────────┐
       └────────────────────────────────────▶│  Device B    │
                                             └──────────────┘
```

- **Sync model:** operation log, not row replication. Every mutation is an `Op`. Devices push their
  outbound ops to a per-household mailbox, pull others' ops, and apply them locally.
- **Crypto:** each device generates a local keypair. Ops are signed by sender, encrypted for each
  recipient device. Server sees opaque blobs.
- **Transport:** chosen — Cloudflare Workers + Durable Objects. Rejected: Turso (encrypted blobs
  defeat its relational/CDC value; introduces account/token surface contradicting the no-account
  goal).
- **Pairing:** in-person QR exchange of public keys + short numeric confirmation.
- **No push:** devices poll on app open / via background fetch with OS-allowed cadence. Push-free
  sync is not instant; UX should set this expectation.

## Data Model

### Field locality on entities

Every entity field is one of three kinds:

| Field                                             | Kind                       | Notes                                            |
| ------------------------------------------------- | -------------------------- | ------------------------------------------------ |
| `id`, `name`, `type`, `currency`, `is_investment` | Shared                     | Identity / facts                                 |
| `is_deleted`                                      | Shared                     | Tombstone. Final                                 |
| `visibility` (new: `private` \| `household`)      | Shared                     | Per-entity visibility decision                   |
| `position` / sort order                           | Per-device                 | View preference                                  |
| `include_in_total`                                | Per-device                 | "What counts as my net worth" is personal        |
| `is_default` (preferred quick-add account)        | Per-device                 | Workflow preference                              |
| `color`                                           | Shared with local override | Shared baseline; per-device override wins if set |
| `icon`                                            | Shared with local override | Same pattern as color                            |
| `owner_device_id` (new)                           | Shared                     | Device that owns the entity; relevant on leave   |

**Income is always private.** Entities with `type='income'` cannot be set to `household`
visibility. The validator rejects any such `entity.set_visibility` op (locally or inbound); the UI
hides the visibility toggle for income entities.

Plans on shared entities are themselves shared (household budget agreement). Plans on private
entities are private to the owner.

Transactions: all fields shared (it's an event). `is_confirmed` shared too — confirmation is
"we acknowledged this happened", not a per-device flag.

Reservations (account ↔ saving): shared. They affect derived balances both partners see.

Notifications, reminders, badge counts, app theme: per-device, as today.

### New tables

```
households (
  id text primary key,
  created_at integer
)

household_members (
  household_id text references households(id),
  device_id text,
  device_name text,
  public_key blob,
  joined_at integer,
  primary key (household_id, device_id)
)

local_device (              -- single-row table
  device_id text primary key,
  private_key blob,
  public_key blob,
  household_id text nullable
)

entity_visibility (
  entity_id text primary key references entities(id),
  visibility text check (visibility in ('private', 'household')) not null default 'private',
  owner_device_id text nullable                 -- null when private; set when shared. Owner keeps
                                                -- the entity on leave; transferrable via op
)

device_entity_preferences (
  device_id text,
  entity_id text references entities(id),
  position integer nullable,
  include_in_total integer nullable,        -- 0/1, null = use shared default
  is_default integer nullable,
  color_override text nullable,              -- null = use shared color
  icon_override text nullable,               -- null = use shared icon
  primary key (device_id, entity_id)
)

op_journal (                -- ops awaiting outbound sync, plus applied-op log
  op_id text primary key,
  hlc text not null,                         -- hybrid logical clock
  device_id text not null,                   -- origin
  kind text not null,
  payload text not null,                     -- json-encoded op body
  state text not null check (state in ('pending', 'sent', 'acked', 'inbound')),
  applied_at integer not null
)

device_cursors (             -- per-peer pull progress
  device_id text primary key,
  last_pulled_hlc text
)

tombstones (                 -- for transactions; entities already soft-delete
  row_table text not null,
  row_id text not null,
  deleted_at_hlc text not null,
  primary key (row_table, row_id)
)
```

Schema migration steps:

1. Add `entity_visibility` (default `private` for all existing rows — backward compatible).
2. Move `position`, `include_in_total`, `is_default` from `entities` to
   `device_entity_preferences`. Backfill the local device's row from current entity values.
3. Add tombstone table; existing entity soft-delete stays in `entities.is_deleted` for now and is
   mirrored to tombstones for sync packet generation.
4. New tables (`households`, `household_members`, `local_device`, `op_journal`, `device_cursors`)
   are additive.

### Render-time merge

Per-entity rendering uses:

```ts
const effective = {
	...entity,
	position: prefs?.position ?? defaultPosition,
	include_in_total: prefs?.include_in_total ?? entity.include_in_total ?? true,
	is_default: prefs?.is_default ?? false,
	color: prefs?.color_override ?? entity.color,
	icon: prefs?.icon_override ?? entity.icon,
};
```

Editing UX:

- Color/icon edits default to "for me only" (write override). A secondary "Apply to household"
  action propagates the change to the shared field.
- A "Reset to household color" gesture clears the override.
- Position, include-in-total, is_default edits are always local; no sync.

## Operation Model

As of KII-134, the authoritative op union lives in `src/sync/ops.ts` and supersedes the sketch below where they differ: (1) `recurrence.update` split into `update_future`, `exclude`, and `deactivate`; (2) `market_value.snapshot` expanded to `{create,update,delete,delete_all}`; (3) `transaction.confirm` takes `ids[]` not a single id, and `recurrence.deactivate` takes `seriesIds[]` so an entity's series retire in one SQLite transaction (KII-199); (4) `plan.delete` keys by plan id not entity id; (5) `recurrence.delete_future` takes an `anchorId`, like `update_future`, and the op reads that row from the DB (KII-203). Additions like `transaction.split` and `import.replace_all` are also implemented. KII-155 added a 25th op kind, `currency.set_all`, described below.

### The Op union

```ts
type Op =
  | { kind: 'entity.create',  fields: EntitySharedFields, ... }
  | { kind: 'entity.update',  id: string, patch: Partial<EntitySharedFields>, ... }
  | { kind: 'entity.delete',  id: string, ... }
  | { kind: 'entity.set_visibility', id: string, visibility: 'private' | 'household',
      share_history?: boolean, ... }
  | { kind: 'entity.transfer_ownership', id: string, new_owner_device_id: string, ... }
  | { kind: 'plan.set',       entity_id: string, amount: number, ... }
  | { kind: 'plan.delete',    entity_id: string, ... }
  | { kind: 'transaction.create', fields: TransactionFields, ... }
  | { kind: 'transaction.update', id: string, patch: Partial<TransactionFields>, ... }
  | { kind: 'transaction.delete', id: string, ... }
  | { kind: 'transaction.confirm', id: string, ... }
  | { kind: 'transaction.batch_create', fields: TransactionFields[], batch_id: string, ... }   // splits
  | { kind: 'reservation.set', account_id: string, saving_id: string, total_amount: number, ... }
  | { kind: 'recurrence.create', template: RecurrenceTemplate, ... }
  | { kind: 'recurrence.update', id: string, patch: Partial<RecurrenceTemplate>, ... }
  | { kind: 'recurrence.delete_future', id: string, from_date: number, ... }
  | { kind: 'market_value.snapshot', entity_id: string, amount: number, date: number, ... }
  | { kind: 'currency.set_all', currency: string, ... }

interface OpEnvelope {
  op_id: string;       // ULID-ish, generated at op creation, never reused
  hlc: string;         // hybrid logical clock at creation
  device_id: string;   // origin device
  signature: string;   // ed25519 over canonical-encoded payload
}
```

Op IDs are distinct from row IDs. A `transaction.create` op has its own `op_id` and produces a
transaction row whose `id` is whatever the op specifies. Two devices that re-receive the same op
recognize it by `op_id` and skip.

### Hybrid Logical Clock

Single string field: `<wall_ms>:<counter>:<device_id>`. Why HLC and not vector clocks: at 2–3
devices per household, vector clocks are overkill; HLC is sortable, almost-monotonic with wall
time (good UX for LWW intuition: "later edit wins matches user expectation"), and tolerant of
modest clock skew.

### `applyOperation` contract

```ts
async function applyOperation(op: OpEnvelope, source: 'local' | 'inbound'): Promise<void>;
```

Behavior:

1. Idempotency: if `op_id` already in `op_journal`, return immediately.
2. Verify signature if `source === 'inbound'`.
3. Validate against domain rules (`utils/transaction-validation.ts`). The validator enforces
   pair-type, currency, deleted-entity, and income-not-shareable rules, but does **not** block
   cross-visibility transactions — see Cross-Visibility Transactions below.
4. Apply to SQLite within a transaction:
    - Conflict resolution per the policy table below
    - Update affected rows
5. Insert into `op_journal` with state `pending` (if local) or `inbound` (if remote).
6. Bump local HLC on inbound to `max(local, remote) + 1`.
7. Trigger Zustand store reconciliation.

Outbound sync runs separately: collect `state='pending'` rows, encrypt for each peer, push, mark
`sent`, await ack, mark `acked`.

### `currency.set_all`

Single app-wide currency (KII-155). One op relabels the `currency` column on all four tables that
carry it — `entities`, `transactions`, `recurrence_templates`, `market_value_snapshots` — inside one
drizzle transaction, with **no `WHERE` clause**. "Set everything to this currency" is naturally
idempotent and self-healing: replaying the op, or applying it to a row that drifted out of sync
with the rest, converges to the same state rather than needing a targeted patch.

It goes through `applyOperation` rather than a direct bulk update specifically because `currency` is
a **shared** field (see [Field locality on entities](#field-locality-on-entities)) — routed through
the chokepoint, the relabel becomes one journal entry and one HLC stamp, so a second household
device learns of the change once the op-log ships. A direct bulk update would bypass that.

**Not value-preserving across currencies.** The op relabels rows; it never rescales amounts. The
stored integer minor units are untouched, so `1050` stays `1050` whether it's read as €10.50 or
¥1,050 after the switch. This is deliberate, not an oversight: rescaling for a currency with a
different decimal count needs rounding, and rounding can break split-leg and reservation sums that
must add up exactly. See the value-preserving note in the Conflict Policy table below.

## Conflict Policy

| Scenario                                                                  | Policy                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two devices edit different fields on same row                             | Per-field LWW (rename + recolor both win)                                                                                                                                                                                                                                                                         |
| Two devices edit same field on same row                                   | LWW by HLC                                                                                                                                                                                                                                                                                                        |
| Delete vs concurrent edit (same row)                                      | **Delete wins.** Edit becomes no-op. Surface a one-time "your edit didn't apply, item was deleted on another device" toast on the editing device when the delete arrives                                                                                                                                          |
| Two creates with different IDs (e.g., both add a "Groceries" transaction) | Both apply. They are independent events, not duplicates. Users decide if one was a mistake                                                                                                                                                                                                                        |
| `reservation.set` from two devices                                        | LWW on `total_amount` (intent semantics, not additive)                                                                                                                                                                                                                                                            |
| Recurrence: delete-future from D vs edit instance ≥ D                     | Delete-future wins for affected instances                                                                                                                                                                                                                                                                         |
| Recurrence: edit instance < D unaffected                                  | Apply normally                                                                                                                                                                                                                                                                                                    |
| Reorder (sort position)                                                   | Never syncs (per-device)                                                                                                                                                                                                                                                                                          |
| Visibility flip (private ↔ household)                                     | LWW on visibility field. Edge case: entity goes private after transactions referencing it have synced — historical transactions stay visible to household; the now-private entity renders as a typed placeholder for any new transactions referencing it                                                          |
| Ownership transfer (`entity.transfer_ownership`)                          | LWW by HLC on `owner_device_id`. If two devices simultaneously transfer same entity, last write wins; the loser device sees the corrected owner on next sync                                                                                                                                                      |
| `currency.set_all` from two devices (concurrent currency switch)          | LWW: whichever op has the later HLC applies last and wins, since the op has no `WHERE` clause and touches every row. **Not value-preserving** — amounts are relabeled, never rescaled, so switching currency and switching back does not restore original amounts unless the two currencies share a decimal count |

The unifying rule: **same row ID → LWW per field; tombstone trumps edit; creates are independent.**

## Cross-Visibility Transactions

Transactions between a shared and a private entity are **allowed**. A transaction is sync-eligible
if **at least one** referenced entity is shared.

**Rendering:** recipients render unknown entities (those they don't have in their visible scope) as
typed placeholders: `Private account`, `Private category`, `Private saving`. The placeholder uses a
lock icon and neutral color. Type is derived from the transaction's allowed pair (account→category
etc.), so no extra data needs to be embedded in the op.

**Example (Jane has a private account; Groceries is shared household-wide):**

- Jane creates `Main Card → Groceries, 35.00`.
- The transaction op syncs (Groceries is shared).
- On Jane's device: rendered normally as "Main Card → Groceries, 35.00".
- On Joe's device: rendered as "Private account → Groceries, 35.00" with the source side locked.
- Both devices' Groceries balance updates by 35.00.

**Awareness, not blocking.** When the user creates a cross-visibility transaction, the UI surfaces
a non-blocking inline notice in the transaction modal: "Household members will see this as
'Private account → Groceries'." This is informational only; the transaction proceeds normally. The
notice is dismissible per session.

**Validator behavior:** the validator does not reject cross-visibility transactions. It only
rejects:

- Invalid type pairs (existing rules)
- Currency mismatches (existing)
- Deleted entity references (existing)
- `entity.set_visibility` targeting an income entity (new)

**Inbound sync:** a peer's transaction op may reference an entity we don't have. We apply the
transaction normally; the renderer falls back to the placeholder for unknown IDs. We do **not**
need to buffer or wait for prerequisites — placeholders cover the gap.

## Sharing History on Visibility Flip

When an entity flips from `private` to `household`, the user is prompted:

> "Share past transactions referencing **Groceries** with your household?"
>
> [Share History] [Only Future]

**Share History:** the originator generates retroactive `transaction.create` ops for every past
transaction referencing the entity, using current HLC values but preserving original
`created_at` timestamps in the payload. Ops are batched and pushed. Recipients apply them and
render with original dates.

**Only Future:** no retroactive ops. Recipients see new transactions referencing this entity going
forward, but the past stays local to the originator.

The cross-visibility rules apply uniformly — past transactions referencing private entities on the
other side render with placeholders for the private side. Nothing is filtered or held back.

The `entity.set_visibility` op carries `share_history?: boolean` so peers know whether to expect a
batch of retroactive ops (mostly for UX: a "syncing N historical transactions…" indicator).

## Leaving and Disbanding Households

A user can leave the household at any time via Settings → Household Sync → Leave Household.

**Owned-entity choice.** For each shared entity owned by the leaving device, the user picks:

- **Keep in Household:** ownership transfers to the **oldest remaining member** (by `joined_at`).
  Generates an `entity.transfer_ownership` op.
- **Make Private:** the entity flips back to `private` visibility, owner stays the leaving device.
  Generates an `entity.set_visibility` op with `visibility='private'` (and `share_history=false`
  semantics — no retroactive op cleanup; recipients' historical view stays as-is, with the entity
  now rendered as a placeholder for any new transactions referencing it).

**Sequence on leave:**

1. User makes per-entity choices (or accepts defaults: Keep in Household for non-income, since
   income can't be shared anyway).
2. Local device generates `entity.transfer_ownership` / `entity.set_visibility` ops and pushes
   them to the mailbox.
3. After ops are acknowledged, the device calls Worker `POST /household/:id/leave` (transport
   layer, not encrypted payload). Worker removes the device from the member list. Surviving
   members will fail to receive new packets from this device and won't have its public key for
   future encryption to it.
4. Locally, `local_device.household_id` clears. The leaving device retains its own private
   entities (and any entities it took private via step 1). Shared entities transferred away are
   no longer visible.

**Disbanding** is implicit: when the last member leaves, the Worker's Durable Object can be
garbage-collected. There is no separate disband flow.

**Non-owner leave** (a member leaves who doesn't own anything shared): no per-entity choices
needed. Step 1 is skipped. Steps 2–4 proceed.

## Mutation Chokepoint Refactor

This is the absorbing refactor. It replaces what the layering proposal called Steps 2, 3, and 4.

### Stage 1 — Operations infrastructure (no UI changes)

- Add `op_journal`, `device_cursors`, `tombstones`, `local_device` tables.
- Add `Op` union, `OpEnvelope`, HLC implementation in `src/sync/`.
- Add `applyOperation(op, source)` with idempotency, validation, and persistence — no transport,
  no crypto.
- Validation: extend `utils/transaction-validation.ts` to enforce all rules at the mutation
  boundary (was: layering Step 2). Same module, more callers.

**Status (2026-05-03, [KII-98](https://linear.app/kopiika/issue/KII-98)):** the no-regret subset
landed. Validation centralization and row-construction extraction are done; op infrastructure is
not yet started.

- Done — `src/utils/transaction-validation.ts` exports `validateTransaction`, `validateUpdate`,
  `ensureValid`, and a typed `TransactionValidationError`. Bidirectional balance-adjustment
  carve-out (account ↔ BAL) lives here; the deleted-entity edit carve-out is preserved in
  `validateUpdate`.
- Done — `src/utils/transaction-builder.ts` holds `buildTransaction`, `buildSplitRows`,
  `buildSavingsReleases`, `buildRecurringTemplate`, plus `normalizeCreateTimestamp` and
  `defaultIsConfirmed`. Builders trust their inputs; validation is run separately by callers.
- Wired through — `addTransaction`, `updateTransaction`, `updateTransactionWithScope` (single +
  future), `addRecurringTransaction`, `reserveToSaving`, `replaceAllData` (CSV import, skip-on-
  invalid), and `backfillRecurrences` (skip templates whose entities became invalid). UI surfaces
  catch `TransactionValidationError` and `Alert.alert`: `transaction-modal.tsx`,
  `entity-detail-modal.tsx`, `reservation-modal.tsx`.
- Caveat — validation runs at the **store boundary**, not yet inside `applyOperation`. The
  validator/builder signatures are deliberately shaped so Stage 1 completion only needs to call
  them from the new `applyOperation` path; no API churn expected.
- Not yet started — `op_journal`/`device_cursors`/`tombstones`/`local_device` tables, the `Op`
  union and `OpEnvelope`, HLC, `applyOperation` itself.

### Stage 2 — Migrate mutations through `applyOperation`

**Status (2026-07-04, [KII-134](https://linear.app/kopiika/issue/KII-134)):** done — all store
mutations now funnel through applyOperation; per-device actions (reorder, default account)
deliberately excluded per field-locality.

Touch each store action one at a time. UI keeps calling `store.addTransaction()`, but the store
action becomes:

```ts
addTransaction: async (input) => {
	const op = buildOp({ kind: 'transaction.create', fields: input });
	await applyOperation(op, 'local');
	// store reconciles from SQLite
};
```

`buildOp` lives in `src/sync/build-op.ts` and handles ID generation, HLC stamping, signing.

Order to migrate:

1. `addTransaction`, `updateTransaction`, `deleteTransaction`, `confirmTransaction` (highest
   value — TransactionModal shrinks once row construction moves into `buildOp`).
2. Recurring transaction creation/edit/delete (with `recurrence.*` ops; the future-instance
   regeneration happens after applying the template op).
3. Reservation flow (`reserveToSaving` becomes a `reservation.set` op; the additive vs
   intent-target semantics get fixed here).
4. Entity create/update/delete, plan set/delete.
5. Import: produces a batch of ops, applies each via `applyOperation`. Atomicity via outer
   transaction.

After this stage:

- `TransactionModal` constructs an _intent_ (form state) and submits via store. Row construction
  lives in `buildOp`. Modal expected to shrink from 1344 LOC to <600.
- Store actions are thin wrappers, ~3 lines each. Store size drops from 1109 LOC.

### Stage 3 — Two-replica local spike

Two in-process app instances sharing nothing but op packets via an in-memory bus. Verify
convergence under:

- Concurrent edits
- Concurrent deletes
- Out-of-order delivery
- Replay (idempotency)
- Conflict policy table cases

This is exactly KII-96 implementation step 3 ("Build pure local sync engine first"). No crypto, no
transport. Pure correctness.

### Stage 4 — Crypto layer

- ed25519 keypair per device, stored in `local_device`.
- Each outbound op encrypted per-recipient (libsodium sealed boxes or X25519 + chacha20-poly1305).
- Signature verification on inbound.

### Stage 5 — Cloudflare Worker + Durable Object transport

Worker routes:

- `POST /household` — create household (returns household_id); creator becomes first member.
- `POST /household/:id/join` — join request: device_id + public_key + signed challenge. Pending
  until existing member confirms in-app.
- `POST /household/:id/confirm` — existing member acks new device.
- `POST /household/:id/packets` — push encrypted packets.
- `GET /household/:id/packets?cursor=X` — pull packets after cursor.
- `POST /household/:id/ack` — ack packets.
- `POST /household/:id/leave` — signed leave notification; Worker removes device from member list.
  Called after the leaving device has pushed final ops (`entity.transfer_ownership` /
  `entity.set_visibility`) and they've been acknowledged.

Durable Object per household holds ordered packet log, member list, and pending-join state. No
domain knowledge.

Authorization: every request signed by device key; DO verifies against household member list.

### Stage 6 — Household UX

- Settings → "Household Sync" entry.
- Create household / join household flows with QR + 6-digit confirm code.
- **Bulk visibility selector at join time** — multi-select existing entities to mark as
  household-shared during onboarding.
- Per-entity visibility toggle on entity detail screen (hidden for `type='income'`).
- **Visual indicator** on entity bubble/row: ⭐ or 🏠 icon for shared, none for private.
- **Share-history opt-in** when flipping private → household: "Share past transactions
  referencing this entity?" [Share History] / [Only Future].
- **Cross-visibility awareness notice** in transaction modal: inline message "Household members
  will see this as 'Private [type] → [other]'." Non-blocking, dismissible per session.
- **Private-entity placeholder rendering** across all transaction surfaces (history, summary,
  entity detail breakdowns, balance derivations): typed label + lock icon when entity ID is not
  in the viewer's visible scope.
- **Leave Household flow** with per-owned-entity choice (Keep in Household / Make Private).
  Defaults reasonably; oldest remaining member auto-becomes new owner for Keep.
- Sync status indicator (last sync, pending count, errors).
- Override UX for color/icon ("for me" vs "for household" + reset).

### Stage 7 — Productionize

- Background fetch / app-open sync cadence.
- Abuse controls (rate limits per household).
- Free-tier monitoring; clear UX for free-tier limits if hit.
- Recovery limitations documented in Settings.

## Mapping Back to the Layering Proposal

| Layering proposal step                    | Status under sync design                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 1. Move balance derivation to domain      | Dropped. Irrelevant to sync; balances are pure functions over current SQLite                                 |
| 2. Validate at mutation boundary          | **Partial (KII-98).** Enforced at store boundary today; moves into `applyOperation` when Stage 1 lands       |
| 3. Extract transaction creation use cases | **Partial (KII-98).** Row construction lives in `transaction-builder.ts`; use-case → op migration is Stage 2 |
| 4. Extract reservation use cases          | **Absorbed.** `reservation.set` op. Stage 2                                                                  |
| 5. Split store into slices                | Deferred. Will need a sync-state slice eventually; bolt on when needed                                       |
| 6. App-owned types + DB mappers           | Dropped. No remote relational schema to decouple from                                                        |
| 7. Reminder orchestration as service      | Orthogonal. Still useful, separate work item                                                                 |
| 8. Remove direct DB calls from UI         | Opportunistic. Fix when a touched component needs cleanup                                                    |

## Open Questions

- **Recurrence-generated occurrences and sync.** Currently the local device generates future
  occurrences from a template. With sync, two devices may generate overlapping occurrences. Either
  (a) only the device that owns the template generates, and others receive `transaction.create`
  ops, or (b) generation is deterministic from the template + a date range, so devices converge
  without explicit sync. Option (b) is simpler if we can guarantee determinism. Decide before
  Stage 2 step 2.
- **Out-of-order arrival.** A `transaction.create` referencing an entity whose `entity.create`
  hasn't arrived yet. Buffer pending ops until prerequisites arrive, or apply optimistically and
  reconcile? Buffering is safer.
- **Key rotation / device removal.** Removing a member from the household should rotate keys so
  they can no longer decrypt new packets. Out of scope for v1 spike but flag in UX.
- **Backup / recovery.** All-devices-lost = data loss. Acceptable for v1 with explicit copy.
  Future: optional encrypted local backup to user's iCloud/Google Drive.
- **Free-tier abuse.** Public DO endpoints invite spam. Need basic rate limits and household
  membership checks before this leaves spike.
- **Test strategy.** Two-replica spike (Stage 3) is unit-testable. Worker + DO need either a
  miniflare-style local harness or staging deployment.

## Migration Order Summary

1. Brainstorm finalized: this doc.
2. Schema migration (additive tables; move per-device fields).
3. `applyOperation` infrastructure, no transport.
4. Migrate store actions through `applyOperation`, one mutation kind at a time.
5. Two-replica correctness spike.
6. Crypto layer.
7. Cloudflare Worker + DO transport.
8. Household UX.
9. Production hardening.

Steps 2–4 are the work that pays off independently of sync (smaller store, smaller
TransactionModal, validation enforcement). Steps 5+ are sync-specific and start once the local
foundation is solid.
