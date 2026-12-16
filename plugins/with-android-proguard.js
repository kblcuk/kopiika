const { withAppBuildGradle } = require('expo/config-plugins');

// Adds two R8 rule files to the release build:
// - Detox's keep rules. @config-plugins/detox 11 only looks for `proguard-android.txt`, so with
//   Expo SDK 58's `proguard-android-optimize.txt` it silently skips them, and the app crashes at
//   launch under Detox. Remove this part once the upstream plugin matches the new template.
// - Our own rules, see android-proguard-rules.pro.
const DETOX_RULES = 'detox/proguard-rules-app.pro';
const APP_RULES = 'plugins/android-proguard-rules.pro';
const PROGUARD_FILES =
	/^([ \t]*)proguardFiles getDefaultProguardFile\([^)]*\),\s*"proguard-rules\.pro"/m;

function addProguardRules(contents) {
	const lines = [];
	if (!contents.includes(DETOX_RULES)) {
		lines.push(
			`proguardFile(new File(["node", "--print", "require.resolve('detox/package.json')"].execute(null, rootDir).text.trim(), "../android/${DETOX_RULES}"))`
		);
	}
	if (!contents.includes(APP_RULES)) {
		lines.push(`proguardFile(new File(rootDir, "../${APP_RULES}"))`);
	}
	if (lines.length === 0) return contents;
	if (!PROGUARD_FILES.test(contents)) {
		throw new Error('with-android-proguard: no proguardFiles line found in app/build.gradle');
	}
	return contents.replace(PROGUARD_FILES, (line, indent) =>
		[line, ...lines.map((rule) => indent + rule)].join('\n')
	);
}

module.exports = function withAndroidProguard(config) {
	return withAppBuildGradle(config, (mod) => {
		mod.modResults.contents = addProguardRules(mod.modResults.contents);
		return mod;
	});
};
