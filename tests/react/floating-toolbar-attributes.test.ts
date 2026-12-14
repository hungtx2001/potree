import { describe, expect, it } from 'vitest';
import { supportsDisplayAttribute } from '../../src/react/FloatingToolbar.js';

function viewerWith(attributes: string[]) {
	const set = new Set(attributes);
	return {
		scene: {
			pointclouds: [
				{
					getAttribute: (name: string) => (set.has(name) ? { name } : undefined),
				},
			],
		},
	};
}

describe('supportsDisplayAttribute', () => {
	it('accepts legacy uppercase attribute names', () => {
		expect(supportsDisplayAttribute(viewerWith(['CLASSIFICATION', 'COLOR_PACKED']), 'classification')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['INTENSITY']), 'intensity')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['RETURN_NUMBER']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['NORMAL']), 'normal')).toBe(true);
	});

	it('accepts modern lowercase metadata names', () => {
		expect(supportsDisplayAttribute(viewerWith(['classification']), 'classification')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['intensity']), 'intensity')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['return number']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['return_number']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['rgba']), 'rgba')).toBe(true);
	});

	it('requires all three NormalX/Y/Z components', () => {
		expect(supportsDisplayAttribute(viewerWith(['NormalX', 'NormalY']), 'normal')).toBe(false);
		expect(supportsDisplayAttribute(viewerWith(['NormalX', 'NormalY', 'NormalZ']), 'normal')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['NORMAL_SPHEREMAPPED']), 'normal')).toBe(true);
	});

	it('rejects missing attributes and requires every cloud to support them', () => {
		expect(supportsDisplayAttribute(viewerWith([]), 'classification')).toBe(false);
		const viewer = viewerWith(['classification']);
		viewer.scene.pointclouds.push({ getAttribute: () => undefined });
		expect(supportsDisplayAttribute(viewer, 'classification')).toBe(false);
	});
});
