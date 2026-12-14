// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const capabilities = vi.hoisted(() => ({ splats: false }));

vi.mock('../../src/core/utils/Features.js', () => ({
	Features: {
		SHADER_SPLATS: { isSupported: () => capabilities.splats },
	},
}));

import { SettingsPanel } from '../../src/react/panels/SettingsPanel.js';
import type { Viewer } from '../../src/viewer/viewer.js';

type Listener = (event: unknown) => void;

function makeViewer() {
	const listeners = new Map<string, Set<Listener>>();
	return {
		useHQ: false,
		setQuality(this: { useHQ: boolean }, quality: string) {
			this.useHQ = quality === 'splats';
		},
		pointBudget: 1_000_000,
		background: 'skybox',
		addEventListener: (type: string, listener: Listener) => {
			const set = listeners.get(type) ?? new Set<Listener>();
			set.add(listener);
			listeners.set(type, set);
		},
		removeEventListener: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
	};
}

afterEach(cleanup);

beforeEach(() => {
	capabilities.splats = false;
});

describe('SettingsPanel HQ splat toggle', () => {
	it('switches quality through viewer.setQuality and reflects it', () => {
		capabilities.splats = true;
		const viewer = makeViewer();
		render(
			<React.StrictMode>
				<SettingsPanel viewer={viewer as unknown as Viewer} />
			</React.StrictMode>
		);

		const toggle = screen.getByLabelText('Splat quality (HQ)') as HTMLInputElement;
		expect(toggle.disabled).toBe(false);
		expect(toggle.checked).toBe(false);

		fireEvent.click(toggle);

		expect(viewer.useHQ).toBe(true);
		expect(toggle.checked).toBe(true);
	});

	it('disables the toggle with a reason when HQ splats are unsupported', () => {
		const viewer = makeViewer();
		render(<SettingsPanel viewer={viewer as unknown as Viewer} />);

		const toggle = screen.getByLabelText('Splat quality (HQ)') as HTMLInputElement;
		expect(toggle.disabled).toBe(true);
		expect(toggle.getAttribute('aria-describedby')).toBe('potree-hq-unsupported-reason');
		expect(screen.getByText(/HQ splat rendering is not supported/)).not.toBeNull();
		expect(viewer.useHQ).toBe(false);
	});
});
