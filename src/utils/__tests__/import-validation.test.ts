import { describe, test, expect } from 'bun:test';
import { parseImportCsv } from '../import';
import { BALANCE_ADJUSTMENT_ENTITY_ID } from '@/src/constants/system-entities';
import { endOfLocalDay } from '../due';
import { VALID_CSV } from './import-fixtures';

describe('parseImportCsv', () => {
	describe('transactions.is_confirmed default', () => {
		const PAST = 1000; // 1970, always past
		const FUTURE = 9_999_999_999_999; // year 2286, always future
		const ENTITIES = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,income,"Salary",EUR,,,0,0,0,true
e2,account,"Bank",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
`;

		test('explicit "true" stays true regardless of timestamp', () => {
			const csv =
				ENTITIES +
				`id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,1000,EUR,${PAST},,,true
t2,e1,e2,2000,EUR,${FUTURE},,,true`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions.find((t) => t.id === 't1')!.is_confirmed).toBe(true);
			expect(result.data.transactions.find((t) => t.id === 't2')!.is_confirmed).toBe(true);
		});

		test('explicit "false" stays false regardless of timestamp', () => {
			const csv =
				ENTITIES +
				`id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,1000,EUR,${PAST},,,false
t2,e1,e2,2000,EUR,${FUTURE},,,false`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions.find((t) => t.id === 't1')!.is_confirmed).toBe(false);
			expect(result.data.transactions.find((t) => t.id === 't2')!.is_confirmed).toBe(false);
		});

		test('empty cell defaults by timestamp (past → true, future → false)', () => {
			const csv =
				ENTITIES +
				`id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,1000,EUR,${PAST},,,
t2,e1,e2,2000,EUR,${FUTURE},,,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions.find((t) => t.id === 't1')!.is_confirmed).toBe(true);
			expect(result.data.transactions.find((t) => t.id === 't2')!.is_confirmed).toBe(false);
		});

		test('missing column defaults by timestamp (past → true, future → false)', () => {
			const csv =
				ENTITIES +
				`id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,1000,EUR,${PAST},
t2,e1,e2,2000,EUR,${FUTURE},`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions.find((t) => t.id === 't1')!.is_confirmed).toBe(true);
			expect(result.data.transactions.find((t) => t.id === 't2')!.is_confirmed).toBe(false);
		});

		test('missing value later today defaults to confirmed (KII-175)', () => {
			// Due by civil day, so it must not land under "Needs confirmation".
			const laterToday = endOfLocalDay(Date.now());
			const csv =
				ENTITIES +
				`id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,1000,EUR,${laterToday},,,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions.find((t) => t.id === 't1')!.is_confirmed).toBe(true);
		});
	});

	test('transactions can reference the system entity', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,owner_id,order,row,position,include_in_total
e1,account,"Bank",EUR,,,,,0,0,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,__system_balance_adjustment__,e1,10000,EUR,1706745600000,Correction`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.transactions).toHaveLength(1);
		expect(result.data.transactions[0]!.from_entity_id).toBe(BALANCE_ADJUSTMENT_ENTITY_ID);
	});

	test('parses recurrence_templates section', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,"Weekly groceries","{""type"":""weekly""}",1706745600000,,,90,"[1706832000000]",false,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.recurrenceTemplates).toHaveLength(1);
		const t = result.data.recurrenceTemplates[0]!;
		expect(t.id).toBe('rt1');
		expect(t.from_entity_id).toBe('e1');
		expect(t.amount_minor).toBe(5000);
		expect(t.note).toBe('Weekly groceries');
		expect(t.rule).toBe('{"type":"weekly"}');
		expect(t.start_date).toBe(1706745600000);
		expect(t.end_date).toBeNull();
		expect(t.end_count).toBeNull();
		// KII-123: legacy inline `exclusions` JSON column is parsed into the
		// in-memory `number[]` representation for forward-compat.
		expect(t.exclusions).toEqual([1706832000000]);
		expect(t.is_deleted).toBe(false);
		expect(t.created_at).toBe(1706745500000);
	});

	test('accepts imports without recurrence_templates section (backward compat)', () => {
		const result = parseImportCsv(VALID_CSV);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.recurrenceTemplates).toEqual([]);
	});

	test('drops recurrence_template referencing unknown entity', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e-gone,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.recurrenceTemplates).toEqual([]);
		expect(result.droppable).toHaveLength(1);
		expect(result.droppable[0]).toMatchObject({
			kind: 'recurrenceTemplate',
			id: 'rt1',
		});
		expect(result.droppable[0]!.reason).toContain('to_entity_id "e-gone"');
	});

	test('drops recurrence_template referencing unknown from entity', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e-gone,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.recurrenceTemplates).toEqual([]);
		expect(result.droppable).toHaveLength(1);
		expect(result.droppable[0]).toMatchObject({
			kind: 'recurrenceTemplate',
			id: 'rt1',
		});
		expect(result.droppable[0]!.reason).toContain('from_entity_id "e-gone"');
	});

	test('happy-path parse returns empty droppable and adjusted', () => {
		const result = parseImportCsv(VALID_CSV);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.droppable).toEqual([]);
		expect(result.adjusted).toEqual([]);
	});

	// A transaction can carry a series_id whose template is absent from the file
	// (e.g. export omits soft-deleted templates, or the template row was dropped
	// for a missing entity). Keeping the dangling series_id would orphan the row:
	// `series_id` has no FK, so it survives into the DB and then can't be
	// deleted/split ("recurrence template … not found"). Sever the dead link on
	// import instead, keeping the transaction as a plain one-off.
	test('clears series_id on a transaction whose template is not in the import', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,5000,EUR,1706745600000,,ghost-template,false

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.transactions).toHaveLength(1);
		expect(result.data.transactions[0]!.id).toBe('t1');
		expect(result.data.transactions[0]!.series_id).toBeNull();
		// The severed recurrence link must be surfaced, not silently dropped
		// (import contract: "Never silently drop user data on import") — and it
		// belongs in `adjusted`, since the transaction itself is imported in
		// full. Reporting it as droppable made the prompt claim the row would
		// be skipped.
		expect(result.adjusted).toContainEqual(
			expect.objectContaining({ kind: 'transaction', id: 't1' })
		);
		expect(result.droppable).toEqual([]);
	});

	test('clears series_id when its template is present but soft-deleted', () => {
		// The store only loads active templates, so a row pointing at a
		// soft-deleted template would render as recurring with an invisible
		// series. Severing keys off active templates, matching what the store
		// will actually have after import.
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,5000,EUR,1706745600000,,rt-dead,false

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt-dead,e1,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,true,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.transactions[0]!.series_id).toBeNull();
		expect(result.adjusted).toContainEqual(
			expect.objectContaining({ kind: 'transaction', id: 't1' })
		);
		expect(result.droppable).toEqual([]);
	});

	test('keeps series_id when its template is present in the import', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note,series_id,is_confirmed
t1,e1,e2,5000,EUR,1706745600000,,rt1,false

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.data.transactions[0]!.series_id).toBe('rt1');
	});

	test('rejects recurrence_template with malformed rule JSON', () => {
		const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,,not-json,1706745600000,,,90,,false,1706745500000`;

		const result = parseImportCsv(csv);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors[0]).toMatch(/rule/i);
	});

	// KII-117 — Domain validation on import (allowed type pairs, currency, amount)
	describe('domain validation', () => {
		test('rejects category → category (blocked pair)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,category,"Groceries",EUR,,,0,0,0,true
e2,category,"Rent",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/category to category/i);
		});

		test('rejects income → category (blocked pair)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,income,"Salary",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/income to category/i);
		});

		test('rejects saving → category (blocked pair)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,saving,"Emergency",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/saving to category/i);
		});

		test('rejects same-entity transfer (from == to)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e1,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/source and destination must differ/i);
		});

		test('rejects currency mismatch between entities', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main EUR",EUR,,,0,0,0,true
e2,category,"USD Goods",USD,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/currency mismatch/i);
		});

		test('rejects non-positive transaction amount', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,0,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/positive integer/i);
		});

		test('accepts transaction whose entity is soft-deleted (historical record)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total,is_deleted
e1,account,"Old Card",EUR,,,0,0,0,true,true
e2,category,"Groceries",EUR,,,0,0,1,true,false

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.transactions).toHaveLength(1);
		});

		test('rejects recurrence_template with blocked pair (category → category)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,category,"Groceries",EUR,,,0,0,0,true
e2,category,"Rent",EUR,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/category to category/i);
		});

		test('rejects recurrence_template with currency mismatch', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main EUR",EUR,,,0,0,0,true
e2,category,"USD Goods",USD,,,0,0,1,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.join('\n')).toMatch(/currency mismatch/i);
		});

		test('accepts recurrence_template whose entity is soft-deleted', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total,is_deleted
e1,account,"Old Card",EUR,,,0,0,0,true,true
e2,category,"Groceries",EUR,,,0,0,1,true,false

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note

# RECURRENCE_TEMPLATES
id,from_entity_id,to_entity_id,amount_minor,currency,note,rule,start_date,end_date,end_count,horizon,exclusions,is_deleted,created_at
rt1,e1,e2,5000,EUR,,"{""type"":""weekly""}",1706745600000,,,90,,false,1706745500000`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(true);
			if (!result.ok) return;
			expect(result.data.recurrenceTemplates).toHaveLength(1);
		});

		test('rejects whole import even if one row is invalid (all-or-nothing)', () => {
			const csv = `# ENTITIES
id,type,name,currency,icon,color,order,row,position,include_in_total
e1,account,"Main",EUR,,,0,0,0,true
e2,category,"Groceries",EUR,,,0,0,1,true
e3,category,"Rent",EUR,,,0,0,2,true

# PLANS
id,entity_id,period,period_start,planned_amount_minor

# TRANSACTIONS
id,from_entity_id,to_entity_id,amount_minor,currency,timestamp,note
t1,e1,e2,5000,EUR,1706745600000,
t2,e2,e3,2500,EUR,1706745700000,`;

			const result = parseImportCsv(csv);
			expect(result.ok).toBe(false);
			if (result.ok) return;
			expect(result.errors.length).toBeGreaterThan(0);
			expect(result.errors.join('\n')).toMatch(/category to category/i);
		});
	});
});
