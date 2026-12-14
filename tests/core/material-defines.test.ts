// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PointCloudMaterial } from '../../src/core/materials/PointCloudMaterial.js';

describe('PointCloudMaterial defines', () => {
	it('keeps defines as a plain record (three >= 0.186 RawShaderMaterial.defines)', () => {
		const material = new PointCloudMaterial();
		expect(Array.isArray(material.defines)).toBe(false);
		expect(material.defines).not.toBeInstanceOf(Map);
		expect(typeof material.defines).toBe('object');
	});

	it('adds and removes #define lines', () => {
		const material = new PointCloudMaterial();

		material.setDefine('depth_pass', '#define hq_depth_pass');
		expect(material.defines.depth_pass).toBe('#define hq_depth_pass');
		expect(material.getDefines()).toContain('#define hq_depth_pass');
		expect(material.vertexShader).toContain('#define hq_depth_pass');

		material.setDefine('depth_pass', '#define hq_depth_pass');
		material.removeDefine('depth_pass');
		expect(material.defines.depth_pass).toBeUndefined();
		expect(material.getDefines()).not.toContain('#define hq_depth_pass');

		// setDefine(undefined) removes as well.
		material.setDefine('use_edl', '#define use_edl');
		material.setDefine('use_edl', undefined);
		expect(material.defines.use_edl).toBeUndefined();
	});
});
