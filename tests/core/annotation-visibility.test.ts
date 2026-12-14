// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Annotation } from '../../src/core/tools/Annotation.js';

function domDisplay(annotation: Annotation): string {
	const element = annotation.domElement as HTMLElement;
	return element.style.display;
}

describe('annotation global visibility', () => {
	it('hides DOM and effective visibility while the global switch is off', () => {
		const root = new Annotation();
		const child = new Annotation({ position: new THREE.Vector3(1, 2, 3) });
		root.add(child);
		child.display = true;
		expect(domDisplay(child)).toBe('');

		child.marker = { visible: true };
		root.setAnnotationsShown(false);

		expect(child.visible).toBe(false);
		expect(root.annotationsShown).toBe(false);
		expect(domDisplay(child)).toBe('none');
		expect(child.marker.visible).toBe(false);

		// updateAnnotations still computes display=true every frame; that must not
		// re-show a globally hidden annotation.
		child.display = false;
		child.display = true;
		expect(domDisplay(child)).toBe('none');

		// Individual visibility is preserved independently of the global switch.
		child.visible = true;
		expect(child._visible).toBe(true);
		expect(child.visible).toBe(false);

		root.setAnnotationsShown(true);
		expect(child.visible).toBe(true);
		expect(domDisplay(child)).toBe('');
		expect(child.marker.visible).toBe(true);

		child.visible = false;
		expect(child.visible).toBe(false);
		root.setAnnotationsShown(true);
		expect(child.visible).toBe(false);
	});

	it('propagates the switch to descendants added while hidden', () => {
		const root = new Annotation();
		root.setAnnotationsShown(false);

		const child = new Annotation({ position: new THREE.Vector3() });
		child.display = true;
		root.add(child);

		expect(child.annotationsShown).toBe(false);
		expect(child.visible).toBe(false);
		expect(domDisplay(child)).toBe('none');
	});
});

describe('POV annotation view storage', () => {
	it('clones the captured camera position/target and reports hasView', () => {
		const cameraPosition = new THREE.Vector3(10, 20, 30);
		const cameraTarget = new THREE.Vector3(1, 2, 3);
		const annotation = new Annotation({ position: new THREE.Vector3(), cameraPosition, cameraTarget });

		cameraPosition.set(0, 0, 0);
		cameraTarget.set(9, 9, 9);

		expect(annotation.hasView()).toBe(true);
		expect(annotation.cameraPosition?.toArray()).toEqual([10, 20, 30]);
		expect(annotation.cameraTarget?.toArray()).toEqual([1, 2, 3]);
	});
});
