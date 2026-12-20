import { Linking, Platform, Pressable, Share, View } from 'react-native';
import Constants from 'expo-constants';
import type { ErrorBoundaryProps } from 'expo-router';

import { Text } from './text';

const REPORT_ADDRESS = 'kblcuk@pm.me';

// Mail clients truncate or refuse long mailto: URLs, so the stack is cut to
// its top frames, which carry the throw site.
const MAX_STACK_LINES = 20;

function buildReport(error: Error): { subject: string; body: string } {
	const version = Constants.expoConfig?.version ?? 'unknown';
	const stack = (error.stack ?? `${error.name}: ${error.message}`)
		.split('\n')
		.slice(0, MAX_STACK_LINES)
		.join('\n');
	return {
		subject: `Kopiika error report (${version})`,
		body: [
			'What were you doing when this happened?',
			'',
			'',
			'---',
			`App version: ${version}`,
			`OS: ${Platform.OS} ${Platform.Version}`,
			'',
			stack,
		].join('\n'),
	};
}

async function sendReport(error: Error) {
	const { subject, body } = buildReport(error);
	const mailto = `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
	try {
		await Linking.openURL(mailto);
	} catch {
		// No mail app to handle mailto: hand the text to the share sheet so the
		// user can still get it to us through some other app.
		await Share.share({ title: subject, message: `To: ${REPORT_ADDRESS}\n\n${body}` });
	}
}

/**
 * The root layout's `ErrorBoundary`: the full-screen fallback for render errors
 * in any route and for startup failures, which DatabaseProvider rethrows.
 *
 * It must not read the store or the DB, since either may be what failed, and it
 * renders outside the gesture-handler root, so it uses RN's Pressable.
 */
export function ErrorScreen({ error, retry }: ErrorBoundaryProps) {
	return (
		<View testID="error-screen" className="flex-1 justify-center bg-paper-100 px-8">
			<Text className="mb-2 font-sans-bold text-2xl text-ink">Something went wrong</Text>
			<Text className="mb-4 font-sans text-base text-ink-muted">
				Kopiika ran into a problem it could not recover from. Your data stays on this
				device. Try again, or send a report so it can be fixed. The report opens in your
				mail app, so you can read it before sending.
			</Text>
			<Text selectable className="mb-8 font-sans text-sm text-ink-muted" numberOfLines={4}>
				{error.message}
			</Text>
			<Pressable
				onPress={() => void retry()}
				accessibilityRole="button"
				className="mb-3 h-12 items-center justify-center rounded-2xl bg-ink"
			>
				<Text className="font-sans-semibold text-base text-paper-50">Try again</Text>
			</Pressable>
			<Pressable
				onPress={() => void sendReport(error)}
				accessibilityRole="button"
				className="h-12 items-center justify-center rounded-2xl border border-paper-300"
			>
				<Text className="font-sans-semibold text-base text-ink">Send report</Text>
			</Pressable>
		</View>
	);
}
