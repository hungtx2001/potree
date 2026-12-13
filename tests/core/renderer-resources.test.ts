import { describe, expect, it } from 'vitest';
import { Renderer } from '../../src/core/rendering/PotreeRenderer.js';

function fakeGl() {
	const counts = { buffers: 0, vao: 0, programs: 0, shaders: 0, deleted: { buffers: 0, vao: 0, programs: 0, shaders: 0 } };
	const gl: Record<string, unknown> = {
		FLOAT: 0x1406,
		UNSIGNED_BYTE: 0x1401,
		UNSIGNED_SHORT: 0x1403,
		UNSIGNED_INT: 0x1405,
		BYTE: 0x1400,
		SHORT: 0x1402,
		INT: 0x1404,
		ARRAY_BUFFER: 0x8892,
		STATIC_DRAW: 0x88e4,
		createVertexArray: () => ({ vao: ++counts.vao }),
		deleteVertexArray: () => { counts.deleted.vao++; },
		createBuffer: () => ({ buffer: ++counts.buffers }),
		deleteBuffer: () => { counts.deleted.buffers++; },
		createProgram: () => ({ program: ++counts.programs }),
		deleteProgram: () => { counts.deleted.programs++; },
		createShader: () => ({ shader: ++counts.shaders }),
		deleteShader: () => { counts.deleted.shaders++; },
		bindVertexArray: () => {},
		bindBuffer: () => {},
		bufferData: () => {},
		vertexAttribPointer: () => {},
		enableVertexAttribArray: () => {},
	};
	return { gl, counts };
}

function fakeGeometry() {
	return {
		attributes: {
			position: {
				count: 1,
				itemSize: 3,
				normalized: false,
				array: new Float32Array([0, 0, 0]),
			},
		},
		addEventListener: () => {},
		removeEventListener: () => {},
	};
}

describe('Renderer GPU resource teardown', () => {
	it('deletes every VBO and the VAO exactly once', () => {
		const { gl, counts } = fakeGl();
		const renderer = new Renderer({ getContext: () => gl } as never);
		const geometry = fakeGeometry();
		const buffer = renderer.createBuffer(geometry);
		renderer.buffers.set(geometry, buffer);

		renderer.deleteBuffer(geometry);
		renderer.deleteBuffer(geometry);

		expect(counts.buffers).toBe(1);
		expect(counts.deleted.buffers).toBe(1);
		expect(counts.vao).toBe(1);
		expect(counts.deleted.vao).toBe(1);
		expect(renderer.buffers.has(geometry)).toBe(false);
	});

	it('releases active and cached shader variants and their uniform buffers', () => {
		const { gl, counts } = fakeGl();
		const renderer = new Renderer({ getContext: () => gl } as never);
		const material = {};
		const activeProgram = gl.createProgram();
		const cachedProgram = gl.createProgram();
		const activeVs = gl.createShader();
		const activeFs = gl.createShader();
		const cachedVs = gl.createShader();
		const cachedFs = gl.createShader();
		const activeUbo = gl.createBuffer();
		const cachedUbo = gl.createBuffer();

		renderer.shaders.set(material, {
			program: activeProgram,
			vs: activeVs,
			fs: activeFs,
			uniformBlocks: { active: { buffer: activeUbo } },
			cache: new Map([
				['variant', {
					program: cachedProgram,
					vs: cachedVs,
					fs: cachedFs,
					uniformBlocks: { cached: { buffer: cachedUbo } },
				}],
			]),
		});

		renderer.releaseMaterial(material);

		expect(counts.deleted.programs).toBe(2);
		expect(counts.deleted.shaders).toBe(4);
		expect(counts.deleted.buffers).toBe(2);
		expect(renderer.shaders.has(material)).toBe(false);
	});
});
