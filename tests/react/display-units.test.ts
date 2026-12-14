// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { LengthUnits } from '../../src/core/types.js';
import { applyAxisTickUnits, formatLength, resolveDisplayUnit } from '../../src/react/displayUnits.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function makeAxes(): SVGSVGElement {
	const svg = document.createElementNS(SVG_NS, 'svg');
	const xAxis = document.createElementNS(SVG_NS, 'g');
	xAxis.setAttribute('class', 'x axis');
	const xLabel = document.createElementNS(SVG_NS, 'text');
	xLabel.textContent = '100';
	xAxis.appendChild(xLabel);

	const yAxis = document.createElementNS(SVG_NS, 'g');
	yAxis.setAttribute('class', 'y axis');
	const yLabel = document.createElementNS(SVG_NS, 'text');
	yLabel.textContent = '10';
	yAxis.appendChild(yLabel);

	const other = document.createElementNS(SVG_NS, 'text');
	other.textContent = '5';

	svg.appendChild(xAxis);
	svg.appendChild(yAxis);
	svg.appendChild(other);
	return svg;
}

describe('display units', () => {
	it('prefers a measurement own unit pair and converts stored values', () => {
		const measure = {
			lengthUnit: LengthUnits.METER,
			lengthUnitDisplay: LengthUnits.FEET,
			scene: { lengthUnit: LengthUnits.METER, lengthUnitDisplay: LengthUnits.METER },
		};
		const resolved = resolveDisplayUnit(measure);
		expect(resolved.unit.code).toBe('ft');
		expect(formatLength(10, resolved.scale)).toBe('32.808');
	});

	it('falls back to the scene pair and then to metres', () => {
		const fromScene = resolveDisplayUnit({
			lengthUnit: null,
			lengthUnitDisplay: null,
			scene: { lengthUnit: LengthUnits.METER, lengthUnitDisplay: LengthUnits.FEET_US },
		});
		expect(fromScene.unit.code).toBe('ft (US)');

		const fallback = resolveDisplayUnit(null);
		expect(fallback.unit.code).toBe('m');
		expect(fallback.scale).toBe(1);
	});

	it('relabels only x/y axis tick text in the display unit', () => {
		const svg = makeAxes();
		applyAxisTickUnits(svg, LengthUnits.FEET.unitspermeter);

		const labels = Array.from(svg.querySelectorAll('text')).map((label) => label.textContent);
		expect(labels).toContain('328.1');
		expect(labels).toContain('32.8');
		// A label outside the axis groups belongs to the profile canvas, not a tick.
		expect(labels).toContain('5');
	});
});
