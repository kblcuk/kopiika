import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { buildCombinedCsv, exportAllData } from '../export';

afterEach(() => {
	mock.restore();
});

test('exportAllData leaves no file in the cache besides the one it shares', async () => {
	spyOn(Sharing, 'isAvailableAsync').mockResolvedValue(true);
	const share = spyOn(Sharing, 'shareAsync').mockResolvedValue();
	const write = spyOn(File.prototype, 'writeSync').mockImplementation(() => {});

	await exportAllData([], [], [], [], []);

	const combined = buildCombinedCsv({
		entities: [],
		plans: [],
		transactions: [],
		recurrenceTemplates: [],
		marketValueSnapshots: [],
	});
	expect(write.mock.calls.map(([content]) => content)).toEqual([combined]);
	expect(share).toHaveBeenCalledTimes(1);
});
