import { execFileSync } from 'child_process';
import { device } from 'detox';

const SCHEME = 'kopiika';
const BUNDLE_ID = 'com.kblcuk.kopiika';

// Opens a deep link in the running app. Use this instead of `device.openURL`.
//
// On iOS, Detox hands the URL to the app delegate. React Native 0.88 ignores
// that route once an app uses the scene life cycle, which the iOS 27 SDK
// requires, so the link is silently dropped. `simctl openurl` goes through iOS
// and reaches the scene delegate, like a link a user taps.
export async function openDeepLink(url: string) {
	if (device.getPlatform() !== 'ios') {
		await device.openURL({ url });
		return;
	}
	// Pre-approve the "Open in kopiika?" system prompt, which would otherwise
	// cover the app and wait for a tap.
	execFileSync('xcrun', [
		'simctl',
		'spawn',
		device.id,
		'defaults',
		'write',
		'com.apple.launchservices.schemeapproval',
		`com.apple.CoreSimulator.CoreSimulatorBridge-->${SCHEME}`,
		'-string',
		BUNDLE_ID,
	]);
	execFileSync('xcrun', ['simctl', 'openurl', device.id, url]);
}
