import { Linking, Share, Text } from 'react-native';
import { Slot } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ErrorScreen } from '../error-screen';

jest.mock('expo-constants', () => ({ expoConfig: { version: '9.8.7' } }));

describe('ErrorScreen as the root ErrorBoundary', () => {
	let consoleErrorSpy: jest.SpyInstance;

	beforeEach(() => {
		// React logs every caught render error.
		consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		consoleErrorSpy.mockRestore();
	});

	it('shows the fallback for a route that throws, and retry renders the route again', async () => {
		let shouldThrow = true;
		function Flaky() {
			if (shouldThrow) throw new Error('render exploded');
			return <Text>route content</Text>;
		}

		renderRouter({
			_layout: { default: () => <Slot />, ErrorBoundary: ErrorScreen },
			index: Flaky,
		});

		expect(screen.getByTestId('error-screen')).toBeTruthy();
		expect(screen.getByText('render exploded')).toBeTruthy();
		expect(screen.queryByText('route content')).toBeNull();

		shouldThrow = false;
		fireEvent.press(screen.getByText('Try again'));

		await waitFor(() => expect(screen.getByText('route content')).toBeTruthy());
		expect(screen.queryByTestId('error-screen')).toBeNull();
	});
});

describe('ErrorScreen send report', () => {
	const error = new Error('cannot read property of undefined');
	error.stack = 'Error: cannot read property of undefined\n    at Thrower (app.js:1:2)';

	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('opens a prefilled email with the error, stack and app version', async () => {
		const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

		render(<ErrorScreen error={error} retry={jest.fn()} />);
		fireEvent.press(screen.getByText('Send report'));

		await waitFor(() => expect(openURL).toHaveBeenCalledTimes(1));
		const [url] = openURL.mock.lastCall ?? [''];
		expect(url.startsWith('mailto:kblcuk@pm.me?')).toBe(true);
		const params = new URLSearchParams(url.slice(url.indexOf('?') + 1));
		expect(params.get('subject')).toBe('Kopiika error report (9.8.7)');
		const body = params.get('body') ?? '';
		expect(body).toContain('App version: 9.8.7');
		expect(body).toContain('Error: cannot read property of undefined');
		expect(body).toContain('at Thrower (app.js:1:2)');
	});

	it('falls back to the share sheet when no mail app can open the email', async () => {
		jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('No activity found'));
		const share = jest
			.spyOn(Share, 'share')
			.mockResolvedValue({ action: 'sharedAction', activityType: undefined });

		render(<ErrorScreen error={error} retry={jest.fn()} />);
		fireEvent.press(screen.getByText('Send report'));

		await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
		const message = (share.mock.lastCall?.[0] as { message: string }).message;
		expect(message).toContain('kblcuk@pm.me');
		expect(message).toContain('cannot read property of undefined');
	});
});
