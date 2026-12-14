// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PointCloudMaterial } from '../../src/core/materials/PointCloudMaterial.js';
import { ClassificationScheme } from '../../src/core/materials/ClassificationScheme.js';

function textureData(material: PointCloudMaterial): Uint8Array {
	const image = material.classificationTexture.image as { data: Uint8Array };
	return image.data;
}

describe('PointCloudMaterial classification LUT', () => {
	it('initialises a visible ASPRS palette instead of an all-zero texture', () => {
		const material = new PointCloudMaterial();
		const data = textureData(material);

		// Class 0 (never classified) must be visible; an alpha of 0 makes the
		// vertex shader cull every point.
		expect(data[3]).toBe(255);
		expect(data[0]).toBe(Math.round(0.5 * 255));

		// Class 2 = ground (brown), class 9 = water (blue).
		expect(Array.from(data.slice(2 * 4, 2 * 4 + 4))).toEqual([161, 82, 46, 255]);
		expect(Array.from(data.slice(9 * 4, 9 * 4 + 4))).toEqual([0, 0, 255, 255]);
	});

	it('updates the LUT when a classification is hidden or recoloured', () => {
		const material = new PointCloudMaterial();
		const data = textureData(material);
		material.classification = {
			...ClassificationScheme.DEFAULT,
			2: {
				...ClassificationScheme.DEFAULT[2],
				visible: false,
			},
			7: {
				...ClassificationScheme.DEFAULT[7],
				color: new (ClassificationScheme.DEFAULT[7].color.constructor as any)(1, 0.5, 0, 1),
			},
		};

		material.recomputeClassification();

		expect(data[2 * 4 + 3]).toBe(0);
		expect(Array.from(data.slice(7 * 4, 7 * 4 + 4))).toEqual([255, 128, 0, 255]);
	});
});
