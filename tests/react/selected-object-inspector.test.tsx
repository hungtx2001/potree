// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cleanup, render, screen } from '@testing-library/react';
import { Measure } from '../../src/core/tools/Measure.js';
import { LengthUnits } from '../../src/core/types.js';
import { SelectedObjectInspector } from '../../src/react/SelectedObjectInspector.js';
import type { Viewer } from '../../src/viewer/viewer.js';

afterEach(cleanup);

function makePointMeasurement(): Measure {
	const measure = new Measure();
	measure.name = 'Point';
	measure.maxMarkers = 1;
	measure.addMarker(new THREE.Vector3(1, 2, 3));
	measure.lengthUnit = LengthUnits.METER;
	measure.lengthUnitDisplay = LengthUnits.FEET;
	const point = measure.points[0];
	point.classification = 6;
	point.intensity = 1234;
	point['return number'] = 2;
	point['source id'] = 7;
	point.rgba = [255, 0, 0, 255];
	return measure;
}

describe('SelectedObjectInspector picked point', () => {
	it('renders world coordinates in the display unit and every picked attribute', () => {
		const measure = makePointMeasurement();
		const attributeTable = {
			getAttributes: () => ({
				attributes: [
					{ name: 'classification' },
					{ name: 'intensity' },
					{ name: 'return number' },
					{ name: 'source id' },
				],
			}),
		};
		const viewer = {
			scene: {
				lengthUnit: LengthUnits.METER,
				lengthUnitDisplay: LengthUnits.METER,
				pointclouds: [attributeTable],
			},
		};

		render(
			<SelectedObjectInspector
				object={measure}
				viewer={viewer as unknown as Viewer}
			/>
		);

		const coordinates = screen.getByRole('group', { name: 'Picked point world coordinates' });
		expect(coordinates.textContent).toContain('3.281');
		expect(coordinates.textContent).toContain('6.562');
		expect(coordinates.textContent).toContain('9.843');
		expect(coordinates.textContent).toContain('ft');

		const table = screen.getByRole('region', { name: 'Picked point attributes' });
		const names = Array.from(table.querySelectorAll('th')).map((cell) => cell.textContent);
		expect(names).toEqual(['classification', 'intensity', 'return number', 'source id', 'rgba']);
		expect(table.textContent).toContain('6');
		expect(table.textContent).toContain('1234');
		expect(table.textContent).toContain('2');
		expect(table.textContent).toContain('7');
		expect(table.textContent).toContain('255, 0, 0, 255');
		expect(table.querySelector('.potree-point-color-swatch')).not.toBeNull();
	});

	it('shows coordinates only when the pick carried no attribute data', () => {
		const measure = makePointMeasurement();
		delete measure.points[0].classification;
		delete measure.points[0].intensity;
		delete measure.points[0]['return number'];
		delete measure.points[0]['source id'];
		delete measure.points[0].rgba;

		const viewer = { scene: { lengthUnit: LengthUnits.METER, lengthUnitDisplay: LengthUnits.METER, pointclouds: [] } };

		render(
			<SelectedObjectInspector
				object={measure}
				viewer={viewer as unknown as Viewer}
			/>
		);

		expect(screen.getByRole('group', { name: 'Picked point world coordinates' })).not.toBeNull();
		expect(screen.queryByRole('region', { name: 'Picked point attributes' })).toBeNull();
	});
});
