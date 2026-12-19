// Fails when a tracked .ts/.tsx file passes MAX_LINES. AGENTS.md ("Keeping it lean") sets
// the limit: a file that reaches it is split, and the limit is not raised.
const MAX_LINES = 1000;

const files = Bun.spawnSync(['git', 'ls-files', '*.ts', '*.tsx'])
	.stdout.toString()
	.split('\n')
	.filter(Boolean);

const over: string[] = [];
for (const path of files) {
	const text = await Bun.file(path).text();
	const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
	if (lines > MAX_LINES) over.push(`${path}: ${lines} lines`);
}

if (over.length > 0) {
	console.error(`Files over ${MAX_LINES} lines; split them along an existing seam:`);
	for (const line of over) console.error(`  ${line}`);
	process.exit(1);
}
console.log(`${files.length} files, none over ${MAX_LINES} lines`);
