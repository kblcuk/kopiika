import { describe, expect, it } from 'bun:test';

import { parseNotes, replaceSection } from '../release-notes';

const CHANGELOG = `# Changelog

Intro line.

## [0.3.42](https://codeberg.org/kblcuk/kopiika/compare/v0.3.41...v0.3.42) (2026-12-20)

### Bug Fixes

* **sync:** Read transactions from the DB inside applyOperation ([cb4f186](https://x/cb4f186))

## [0.3.41](https://codeberg.org/kblcuk/kopiika/compare/v0.3.40...v0.3.41) (2026-12-19)

### Bug Fixes

* **reservations:** Read the current reservation from the DB ([4f33e65](https://x/4f33e65))
`;

const NOTES = '### Fixed\n\n* Synced changes no longer show outdated amounts';

describe('replaceSection', () => {
	it('swaps only the body of the given version, keeping its header and older releases', () => {
		const result = replaceSection(CHANGELOG, '0.3.42', NOTES);

		expect(result).toBe(`# Changelog

Intro line.

## [0.3.42](https://codeberg.org/kblcuk/kopiika/compare/v0.3.41...v0.3.42) (2026-12-20)

### Fixed

* Synced changes no longer show outdated amounts

## [0.3.41](https://codeberg.org/kblcuk/kopiika/compare/v0.3.40...v0.3.41) (2026-12-19)

### Bug Fixes

* **reservations:** Read the current reservation from the DB ([4f33e65](https://x/4f33e65))
`);
	});

	it('replaces a section that runs to the end of the file', () => {
		const result = replaceSection(CHANGELOG, '0.3.41', NOTES);

		expect(result.endsWith(`(2026-12-19)\n\n${NOTES}\n`)).toBe(true);
		expect(result).toContain('Read transactions from the DB inside applyOperation');
	});

	it('does not match a version that only shares a prefix', () => {
		expect(() => replaceSection(CHANGELOG, '0.3.4', NOTES)).toThrow('no section for 0.3.4');
	});
});

describe('parseNotes', () => {
	it('rejects chatter around the notes, which the changelog parsers would drop or garble', () => {
		expect(parseNotes(`Here are the release notes:\n\n${NOTES}`)).toBeNull();
		expect(parseNotes(`${NOTES}\n\nLet me know if you want changes.`)).toBeNull();
	});

	it('rejects headings with no bullets', () => {
		expect(parseNotes('### Fixed\n\n### Under the hood')).toBeNull();
	});

	it('unwraps a code fence and normalises dash bullets to the changelog style', () => {
		expect(parseNotes('```markdown\n### Fixed\n\n- Something works again\n```')).toBe(
			'### Fixed\n\n* Something works again'
		);
	});
});
