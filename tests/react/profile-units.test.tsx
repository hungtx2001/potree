// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import { LengthUnits } from '../../src/core/types.js';
import { ProfileViewer, type SelectedPointInfo } from '../../src/react/ProfileViewer.js';
import type { Viewer } from '../../src/viewer/viewer.js';

afterEach(cleanup);

type Listener = (event: unknown) => void;

function makeViewer() {
	const listeners = new Map<string, Set<Listener>>();
	const listen = (type: string, listener: Listener) => {
		const set = listeners.get(type) ?? new Set<Listener>();
		set.add(listener);
		listeners.set(type, set);
	};
	const unlisten = (type: string, listener: Listener) => listeners.get(type)?.delete(listener);
	const emit = (type: string, event: unknown) => listeners.get(type)?.forEach((listener) => listener(event));

	const profileWindow = {
		renderer: undefined,
		pointclouds: new Map(),
		addEventListener: listen,
		removeEventListener: unlisten,
		render: vi.fn(),
		renderAxes: vi.fn(),
	};
	const viewer = {
		profileWindow,
		scene: { lengthUnit: LengthUnits.METER, lengthUnitDisplay: LengthUnits.FEET_US },
		addEventListener: listen,
		removeEventListener: unlisten,
	};
	return { viewer, profileWindow, emit };
}

function pointInfo(): SelectedPointInfo {
	return {
		point: {},
		position: [1, 2, 3],
		mileage: 10,
		elevation: 30.5,
		rgba: null,
		classification: 2,
		intensity: null,
		gpsTime: null,
		attributes: {},
		pointcloudName: 'cloud',
	};
}

describe('ProfileViewer display units', () => {
	it('labels the scene unit and converts the selected point mileage/elevation', () => {
		const { viewer, emit } = makeViewer();
		const { container } = render(
			<React.StrictMode>
				<ProfileViewer viewer={viewer as unknown as Viewer} />
			</React.StrictMode>
		);

		expect(container.querySelector('.potree-profile-unit')?.textContent).toContain('ft (US)');

		act(() => emit('point_selected', { point: pointInfo() }));

		expect(screen.getByText('100.065 ft (US)')).not.toBeNull();
		expect(screen.getByText('32.808 ft (US)')).not.toBeNull();
	});

	it('relabels freshly rendered axis ticks in the display unit', () => {
		const { viewer, profileWindow } = makeViewer();
		const { container } = render(
			<React.StrictMode>
				<ProfileViewer viewer={viewer as unknown as Viewer} />
			</React.StrictMode>
		);

		const svg = container.querySelector<SVGSVGElement>('.potree-profile-svg');
		expect(svg).not.toBeNull();
		if (!svg) return;

		const xAxis = document.createElementNS('http://www.w3.org/2000/svg', 'g');
		xAxis.setAttribute('class', 'x axis');
		const tick = document.createElementNS('http://www.w3.org/2000/svg', 'text');
		tick.textContent = '100';
		xAxis.appendChild(tick);
		svg.appendChild(xAxis);

		profileWindow.renderAxes();

		expect(tick.textContent).toBe('328.1');
	});
});
