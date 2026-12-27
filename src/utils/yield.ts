/**
 * Runs `callback` once the JS thread is idle, or after `timeoutMs` at the
 * latest. Falls back to a macrotask where `requestIdleCallback` doesn't exist
 * (e.g. under bun test). Returns a function that cancels the pending call.
 *
 * Imports nothing from `react-native`, which bun test can't load.
 */
export function runWhenIdle(callback: () => void, timeoutMs: number): () => void {
	// Called as members of `globalThis`: browser-hosted versions throw "Illegal
	// invocation" when called without their receiver.
	if (globalThis.requestIdleCallback && globalThis.cancelIdleCallback) {
		const handle = globalThis.requestIdleCallback(() => callback(), { timeout: timeoutMs });
		return () => globalThis.cancelIdleCallback(handle);
	}

	const handle = setTimeout(callback, 0);
	return () => clearTimeout(handle);
}
