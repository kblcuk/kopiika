// Rewrites the newest CHANGELOG.md section as user-facing release notes drafted by an LLM,
// then opens the draft in $EDITOR for review before commit-and-tag-version commits it.
//
// Usage, fallbacks and KOPIIKA_NOTES_CMD: docs/RELEASING.md, "Release Notes". `--print`
// exists because commit-and-tag-version skips hooks on --dry-run.
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_COMMAND = `claude -p --model sonnet --tools "" --strict-mcp-config --no-session-persistence`;
const PROMPT_PATH = join(import.meta.dir, 'release-notes-prompt.md');
const REVIEW_NOTE =
	'<!-- Release notes draft. Edit and save, or empty the file to keep the commit-based notes. -->';

/** Accepts only the shape both CHANGELOG parsers read: `### Section` headings with bullets. */
export function parseNotes(output: string): string | null {
	const notes = output
		.trim()
		.replace(/^```\w*\n([\s\S]*?)\n```$/, '$1')
		.trim();
	const lines = notes.split('\n').filter((line) => line.trim() !== '');
	if (!/^### \S/.test(lines[0] ?? '')) return null;
	const valid = lines.every((line) => /^### \S/.test(line) || /^[*-] \S/.test(line));
	const hasBullet = lines.some((line) => /^[*-] /.test(line));
	return valid && hasBullet ? notes.replace(/^- /gm, '* ') : null;
}

/** Replaces the body of `version`'s section, keeping its header line and every other section. */
export function replaceSection(changelog: string, version: string, notes: string): string {
	const start = changelog.indexOf(`\n## [${version}]`);
	if (start === -1) throw new Error(`CHANGELOG.md has no section for ${version}`);

	const bodyStart = changelog.indexOf('\n', start + 1) + 1;
	const next = changelog.indexOf('\n## [', bodyStart);
	const rest = next === -1 ? '' : changelog.slice(next);

	return `${changelog.slice(0, bodyStart)}\n${notes.trim()}\n${rest}`;
}

function git(...args: string[]): string {
	const result = Bun.spawnSync(['git', ...args]);
	if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
	return result.stdout.toString().trim();
}

function draftNotes(scratch: string): string | null {
	// In the hook the new tag does not exist yet, so this is the previous release.
	const previous = git('describe', '--tags', '--abbrev=0');
	const commits = git('log', '--no-merges', '--format=---%n%B', `${previous}..HEAD`);
	if (!commits) {
		say(`No commits since ${previous}.`);
		return null;
	}
	const prompt = `${readFileSync(PROMPT_PATH, 'utf8')}\n<commits>\n${commits}\n</commits>\n`;
	const command = process.env.KOPIIKA_NOTES_CMD || DEFAULT_COMMAND;

	say(`Drafting release notes for ${previous}..HEAD with: ${command}`);
	// A temp cwd keeps the repo's agent instructions out of the model's context.
	const result = Bun.spawnSync(['sh', '-c', command], {
		cwd: scratch,
		stdin: Buffer.from(prompt),
	});
	if (result.exitCode !== 0) {
		say(`Notes command failed (${result.exitCode}): ${result.stderr.toString().trim()}`);
		return null;
	}
	const notes = parseNotes(result.stdout.toString());
	if (!notes) say(`Notes command printed no ### sections:\n${result.stdout}`);
	return notes;
}

// commit-and-tag-version captures a hook's stdout and stderr, so the terminal is reached
// through /dev/tty. Without one (CI, a pipe) the draft is used unreviewed.
function hasTty(): boolean {
	try {
		closeSync(openSync('/dev/tty', 'r+'));
		return true;
	} catch {
		return false;
	}
}

function say(message: string) {
	try {
		writeFileSync('/dev/tty', `  ${message}\n`);
	} catch {
		console.error(message);
	}
}

function review(draft: string, scratch: string): string | null {
	if (!hasTty()) return draft;

	const file = join(scratch, 'RELEASE_NOTES.md');
	writeFileSync(file, `${REVIEW_NOTE}\n\n${draft}\n`);
	// Throwing here would fail the release with the version bumped but uncommitted, so
	// invalid edits reopen the editor instead.
	for (;;) {
		const editor = Bun.spawnSync([
			'sh',
			'-c',
			'${VISUAL:-${EDITOR:-vi}} "$1" </dev/tty >/dev/tty 2>&1',
			'sh',
			file,
		]);
		if (editor.exitCode !== 0) return null;
		const edited = readFileSync(file, 'utf8')
			.replace(/^\s*<!--[\s\S]*?-->/, '')
			.trim();
		if (!edited) return null;
		const notes = parseNotes(edited);
		if (notes) return notes;
		say('The notes need ### headings with * bullets and nothing else. Reopening the editor.');
	}
}

function main(scratch: string) {
	const draft = draftNotes(scratch);
	if (process.argv.includes('--print')) {
		console.log(draft ?? '(no draft: the commit-based notes would be kept)');
		return;
	}
	if (!draft) {
		say('Keeping the commit-based notes.');
		return;
	}

	const notes = review(draft, scratch);
	if (!notes) {
		say('Draft emptied or editor aborted: keeping the commit-based notes.');
		return;
	}
	const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
	writeFileSync(
		'CHANGELOG.md',
		replaceSection(readFileSync('CHANGELOG.md', 'utf8'), version, notes)
	);
	say(`Wrote release notes for ${version} to CHANGELOG.md.`);
}

if (import.meta.main) {
	const scratch = mkdtempSync(join(tmpdir(), 'release-notes-'));
	try {
		main(scratch);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}
