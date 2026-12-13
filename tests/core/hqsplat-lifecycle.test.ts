import { describe, expect, it } from 'vitest';
import { HQSplatRenderer } from '../../src/core/rendering/HQSplatRenderer.js';

const glStub = {} as unknown as WebGLRenderingContext;

function fakeViewer() {
	return { renderer: { getContext: () => glStub } } as never;
}

function trackedMaterial() {
	const material: { disposals: number; dispose: () => void } = {
		disposals: 0,
		dispose() {
			material.disposals++;
		},
	};
	return material;
}

describe('HQSplatRenderer ownership', () => {
	it('disposes only the materials owned for the removed cloud', () => {
		const hq = new HQSplatRenderer(fakeViewer());
		const removed = {};
		const kept = {};
		const removedDepth = trackedMaterial();
		const removedAttribute = trackedMaterial();
		const keptDepth = trackedMaterial();
		hq.depthMaterials.set(removed, removedDepth as never);
		hq.attributeMaterials.set(removed, removedAttribute as never);
		hq.depthMaterials.set(kept, keptDepth as never);

		hq.removePointCloud(removed);

		expect(removedDepth.disposals).toBe(1);
		expect(removedAttribute.disposals).toBe(1);
		expect(keptDepth.disposals).toBe(0);
		expect(hq.depthMaterials.has(removed)).toBe(false);
		expect(hq.attributeMaterials.has(removed)).toBe(false);
		expect(hq.depthMaterials.get(kept)).toBe(keptDepth);
	});

	it('reset releases every per-cloud material so a scene switch retains none', () => {
		const hq = new HQSplatRenderer(fakeViewer());
		const a = trackedMaterial();
		const b = trackedMaterial();
		hq.depthMaterials.set({}, a as never);
		hq.attributeMaterials.set({}, b as never);

		hq.reset();

		expect(a.disposals).toBe(1);
		expect(b.disposals).toBe(1);
		expect(hq.depthMaterials.size).toBe(0);
		expect(hq.attributeMaterials.size).toBe(0);
	});

	it('dispose is idempotent and drops render targets and normalization materials', () => {
		const hq = new HQSplatRenderer(fakeViewer());
		hq.init();
		const depthMaterial = trackedMaterial();
		hq.depthMaterials.set({}, depthMaterial as never);

		hq.dispose();

		expect(depthMaterial.disposals).toBe(1);
		expect(hq.normalizationMaterial).toBeNull();
		expect(hq.normalizationEDLMaterial).toBeNull();
		expect(hq.initialized).toBe(false);

		hq.dispose();
		expect(depthMaterial.disposals).toBe(1);
	});

	it('leaves no per-cloud material after repeated load/remove cycles', () => {
		const hq = new HQSplatRenderer(fakeViewer());
		const materials: { disposals: number }[] = [];
		for (let cycle = 0; cycle < 5; cycle++) {
			const cloud = {};
			const depth = trackedMaterial();
			const attribute = trackedMaterial();
			materials.push(depth, attribute);
			hq.depthMaterials.set(cloud, depth as never);
			hq.attributeMaterials.set(cloud, attribute as never);
			hq.removePointCloud(cloud);
		}

		expect(hq.depthMaterials.size).toBe(0);
		expect(hq.attributeMaterials.size).toBe(0);
		expect(materials.every(material => material.disposals === 1)).toBe(true);
	});
});
