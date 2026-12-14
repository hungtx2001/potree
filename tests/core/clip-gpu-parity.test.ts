// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
	MAX_CLIPPOLYGON_VERTICES,
	PointCloudMaterial,
} from '../../src/core/materials/PointCloudMaterial.js';
import { Renderer } from '../../src/core/rendering/PotreeRenderer.js';

function clipBox(): { inverse: THREE.Matrix4 } {
	return { inverse: new THREE.Matrix4() };
}

function clipPolygon(vertexCount: number): { markers: { position: { x: number; y: number; z: number } }[] } {
	return {
		markers: Array.from({ length: vertexCount }, (_, i) => ({
			position: { x: i, y: i, z: 0 },
		})),
	};
}

function cropUniform(material: PointCloudMaterial): Float32Array {
	return material.uniforms.uCropVertices.value as Float32Array;
}

function fakeGl(): {
	gl: Record<string, unknown>;
	uploads: { location: unknown; vertices: Float32Array }[];
} {
	const uploads: { location: unknown; vertices: Float32Array }[] = [];
	const noop = () => {};
	const gl: Record<string, unknown> = {
		FLOAT: 0x1406,
		UNSIGNED_BYTE: 0x1401,
		UNSIGNED_SHORT: 0x1403,
		UNSIGNED_INT: 0x1405,
		BYTE: 0x1400,
		SHORT: 0x1402,
		INT: 0x1404,
		createVertexArray: () => ({}),
		deleteVertexArray: noop,
		createBuffer: () => ({}),
		deleteBuffer: noop,
		bindVertexArray: noop,
		bindBuffer: noop,
		bufferData: noop,
		vertexAttribPointer: noop,
		enableVertexAttribArray: noop,
		disableVertexAttribArray: noop,
		uniformMatrix4fv: noop,
		uniform1iv: noop,
		uniform3fv: noop,
		uniform2fv: (location: unknown, vertices: Float32Array) => {
			uploads.push({ location, vertices });
		},
		drawArrays: noop,
	};
	return { gl, uploads };
}

function fakeShader() {
	const uniformCalls: [string, unknown][] = [];
	const shader = {
		uniformLocations: {
			modelMatrix: 'modelMatrix',
			modelViewMatrix: 'modelViewMatrix',
			'uCropVertices[0]': 'uCropVertices[0]',
		} as Record<string, unknown>,
		uniforms: {
			'uCropVertices[0]': { location: 'uCropVertices[0]', value: null },
		} as Record<string, { location: unknown; value: unknown; cropVersion?: number }>,
		setUniform1f: (name: string, value: number) => {
			uniformCalls.push([name, value]);
		},
		setUniform: (name: string, value: unknown) => {
			uniformCalls.push([name, value]);
		},
		setUniform1i: (name: string, value: number) => {
			uniformCalls.push([name, value]);
		},
		setUniform2f: (name: string, value: unknown) => {
			uniformCalls.push([name, Array.isArray(value) ? [...value] : value]);
		},
	};
	return { shader, uniformCalls };
}

function fakeNode(x = 0, y = 0) {
	const geometry = {
		attributes: {
			position: {
				count: 1,
				itemSize: 3,
				normalized: false,
				version: 0,
				array: new Float32Array(3),
			},
		},
		addEventListener: () => {},
		removeEventListener: () => {},
	};
	return {
		sceneNode: {
			updateMatrixWorld: () => {},
			matrixWorld: new THREE.Matrix4().makeTranslation(x, y, 0),
		},
		geometryNode: { geometry, estimatedSpacing: 1 },
		getLevel: () => 0,
	};
}

describe('WebODM GPU crop polygon', () => {
	it('stores crop vertices relative to a double origin and bumps the version', () => {
		const material = new PointCloudMaterial();
		expect(material.cropVertexCount).toBe(0);
		expect(cropUniform(material).length).toBe(0);

		material.setCropPolygon([
			{ x: 1, y: 2 },
			{ x: 3, y: 4 },
			{ x: 5, y: 6 },
		]);

		expect(material.cropVertexCount).toBe(3);
		expect(material.cropOrigin).toEqual([1, 2]);
		expect(Array.from(cropUniform(material))).toEqual([0, 0, 2, 2, 4, 4]);
		expect(cropUniform(material)).toBe(material.cropVertices);
		expect(material.cropOrigin[0] + cropUniform(material)[2]).toBe(3);
		expect(material.cropVerticesVersion).toBeGreaterThan(0);
	});

	it('keeps sub-meter crop geometry precise at 5,000,000 m coordinates', () => {
		const material = new PointCloudMaterial();
		const baseX = 5_000_000.1;
		const baseY = 5_000_000.2;

		material.setCropPolygon([
			{ x: baseX, y: baseY },
			{ x: baseX + 0.3, y: baseY },
			{ x: baseX + 0.3, y: baseY + 0.4 },
		]);

		expect(material.cropOrigin).toEqual([baseX, baseY]);
		expect(material.cropVertices[2]).toBeCloseTo(0.3, 5);
		expect(material.cropVertices[3]).toBeCloseTo(0, 6);
		expect(material.cropOrigin[0] + material.cropVertices[2]).toBeCloseTo(baseX + 0.3, 5);
		expect(material.cropOrigin[1] + material.cropVertices[5]).toBeCloseTo(baseY + 0.4, 5);
	});

	it('replaces the buffer on every change and disables on null', () => {
		const material = new PointCloudMaterial();
		material.setCropPolygon([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]);
		const first = material.cropVertices;
		const firstVersion = material.cropVerticesVersion;

		material.setCropPolygon([{ x: 2, y: 2 }, { x: 3, y: 2 }, { x: 2, y: 3 }]);
		expect(material.cropVertices).not.toBe(first);
		expect(material.cropVerticesVersion).toBeGreaterThan(firstVersion);

		material.setCropPolygon(null);
		expect(material.cropVertexCount).toBe(0);
		expect(cropUniform(material).length).toBe(0);
	});

	it('rejects degenerate crop polygons with a warning instead of clipping everything', () => {
		const material = new PointCloudMaterial();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		material.setCropPolygon([{ x: 0, y: 0 }, { x: 1, y: 1 }]);

		expect(warn).toHaveBeenCalled();
		expect(material.cropVertexCount).toBe(0);
	});

	it('uploads the crop uniform once per material change and offsets it per node', () => {
		const { gl, uploads } = fakeGl();
		const renderer = new Renderer({ getContext: () => gl } as never);
		const material = new PointCloudMaterial();
		const baseX = 5_000_000.25;
		const baseY = 4_000_000.5;
		material.setCropPolygon([
			{ x: baseX, y: baseY },
			{ x: baseX + 10, y: baseY },
			{ x: baseX, y: baseY + 10 },
		]);

		const octree = { material };
		const nodes = [
			fakeNode(baseX + 0.5, baseY + 0.75),
			fakeNode(baseX - 0.25, baseY + 0.125),
		];
		const camera = { matrixWorldInverse: new THREE.Matrix4() };
		const { shader, uniformCalls } = fakeShader();

		renderer.renderNodes(octree, nodes, null, camera, null, shader);

		expect(uploads).toHaveLength(1);
		expect(uploads[0].vertices).toBe(material.cropVertices);
		expect(uploads[0].location).toBe('uCropVertices[0]');

		// Two nodes but one uniform upload; another frame with unchanged material adds none.
		renderer.renderNodes(octree, nodes, null, camera, null, shader);
		expect(uploads).toHaveLength(1);

		material.setCropPolygon([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }]);
		renderer.renderNodes(octree, nodes, null, camera, null, shader);
		expect(uploads).toHaveLength(2);
		expect(uploads[1].vertices).toBe(material.cropVertices);

		const offsets = uniformCalls
			.filter(([name]) => name === 'uCropOffset')
			.map(([, value]) => value as number[]);
		expect(offsets.slice(0, 2)).toEqual([[0.5, 0.75], [-0.25, 0.125]]);

		const fadeValues = uniformCalls
			.filter(([name]) => name === 'uFade')
			.map(([, value]) => value as number);
		expect(fadeValues.length).toBe(nodes.length * 3);
		expect(fadeValues.every((value) => value >= 0 && value <= 1)).toBe(true);
	});
});

describe('WebODM clip selection and highlight', () => {
	it('keeps legacy defaults: all boxes clip, nothing highlights', () => {
		const material = new PointCloudMaterial();
		expect(material.clipSelected).toEqual([-1, -2]);
		expect(material.clipHighlight).toEqual([0, 0]);

		material.setClipBoxes([clipBox(), clipBox(), clipBox()]);
		expect(material.clipHighlight).toEqual([3, 0]);
	});

	it('applies and resets selected/highlight ranges through the uniforms', () => {
		const material = new PointCloudMaterial();
		material.setClipBoxes([clipBox(), clipBox(), clipBox()]);

		material.setClipSelected([0, 1]);
		expect(material.clipSelected).toEqual([0, 1]);

		material.setClipHighlight([2, 1]);
		material.setClipBoxes([clipBox(), clipBox(), clipBox(), clipBox()]);
		expect(material.clipHighlight).toEqual([2, 1]);

		material.setClipSelected(null);
		material.setClipHighlight(null);
		expect(material.clipSelected).toEqual([-1, -2]);
		expect(material.clipHighlight).toEqual([4, 0]);
	});
});

describe('clip polygon vertex limit', () => {
	it('keeps the shader and the TS constant in sync', () => {
		const material = new PointCloudMaterial();

		expect(material.vertexShader).toContain(`#define max_clippolygon_vertices ${MAX_CLIPPOLYGON_VERTICES}`);
		expect(material.vertexShader).toContain('uniform vec3 uClipPolygonVertices[num_clippolygons * max_clippolygon_vertices]');
		expect(material.vertexShader).toContain('for(int i = 0; i < max_clippolygon_vertices; i++)');
		expect(material.vertexShader).toContain('vec3 verti = uClipPolygonVertices[polyIdx * max_clippolygon_vertices + i]');
	});

	it('accepts the limit and rejects larger polygons at set time', () => {
		const material = new PointCloudMaterial();

		material.setClipPolygons([clipPolygon(MAX_CLIPPOLYGON_VERTICES)]);
		expect(material.clipPolygons[0].markers).toHaveLength(MAX_CLIPPOLYGON_VERTICES);

		expect(() => material.setClipPolygons([clipPolygon(MAX_CLIPPOLYGON_VERTICES + 1)]))
			.toThrow(RangeError);
		expect(() => material.setClipPolygons([clipPolygon(MAX_CLIPPOLYGON_VERTICES)], 8))
			.toThrow(/maximum is 8/);
	});
});

describe('WebODM GPU crop/highlight/fade shader path', () => {
	it('declares the crop, highlight and fade uniforms and discards cropped/faded points', () => {
		const material = new PointCloudMaterial();
		const source = material.vertexShader;

		expect(source).toContain('uniform vec2 uCropVertices[num_cropvertices]');
		expect(source).toContain('uniform vec2 uCropOffset');
		expect(source).toContain('bool pointInCropPolygon(vec2 p)');
		expect(source).toContain('vec2 cropRelativePosition = cropLinearPosition.xy + uCropOffset');
		expect(source).toContain('modelMatrix[0].xyz * position.x');
		expect(source).toContain('if (!pointInCropPolygon(cropRelativePosition))');
		expect(source).toContain('gl_Position = vec4(100.0, 100.0, 100.0, 0.0);');
		expect(source).toContain('uniform vec2 clipSelected');
		expect(source).toContain('uniform vec2 clipHighlight');
		expect(source).toContain('vColor.r += 0.5');
		expect(source).toContain('uniform float uFade');
		expect(source).toContain('if(uFade <= fadeSeed)');
	});
});
