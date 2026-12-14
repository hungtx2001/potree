// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import * as TWEEN from '@tweenjs/tween.js';
import { Scene } from '../../src/core/Scene.js';
import { View } from '../../src/core/navigation/View.js';
import { EventDispatcher } from '../../src/core/EventDispatcher.js';
import { Annotation } from '../../src/core/tools/Annotation.js';
import { AnnotationTool } from '../../src/core/tools/AnnotationTool.js';

function cameraAt(position: THREE.Vector3, target: THREE.Vector3): THREE.PerspectiveCamera {
	const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 10000);
	camera.position.copy(position);
	camera.lookAt(target);
	camera.updateMatrixWorld();
	return camera;
}

function flushTweens(): void {
	TWEEN.update(performance.now() + 5000);
}

describe('POV annotation restore', () => {
	it('moves the scene view to the stored position, target and orientation', () => {
		const scene = new Scene();
		const storedPosition = new THREE.Vector3(12, -4, 8);
		const storedTarget = new THREE.Vector3(2, 3, -1);
		const view = new View();
		view.position.set(100, 100, 100);
		view.lookAt(new THREE.Vector3(100, 101, 100));
		scene.view = view;
		scene.getActiveCamera = () => cameraAt(new THREE.Vector3(100, 100, 100), new THREE.Vector3(100, 101, 100));

		const annotation = new Annotation({
			position: new THREE.Vector3(5, 5, 5),
			cameraPosition: storedPosition,
			cameraTarget: storedTarget,
		});
		annotation.scene = scene;
		annotation.moveHere();
		flushTweens();

		expect(view.position.distanceTo(storedPosition)).toBeLessThan(1e-6);
		expect(view.getPivot().distanceTo(storedTarget)).toBeLessThan(1e-6);
		expect(view.direction.dot(storedTarget.clone().sub(storedPosition).normalize())).toBeGreaterThan(0.999999);
	});
});

class PovViewer extends EventDispatcher {
	renderer: { domElement: HTMLCanvasElement };
	scene: Scene;
	inputHandler: {
		drag: { object: unknown } | null;
		startDragging: (object: unknown) => void;
	};
	showAnnotations = true;

	constructor() {
		super();
		this.renderer = { domElement: document.createElement('canvas') };
		this.scene = new Scene();
		this.inputHandler = {
			drag: null,
			startDragging: (object) => {
				this.inputHandler.drag = object ? { object } : null;
			},
		};
	}
}

describe('POV annotation creation', () => {
	it('captures the active view when the caller only marks the insertion as POV', () => {
		const viewer = new PovViewer();
		viewer.scene.view.position.set(4, 5, 6);
		viewer.scene.view.lookAt(new THREE.Vector3(1, 1, 1));
		viewer.scene.cameraP.position.copy(viewer.scene.view.position);
		const expectedTarget = viewer.scene.view.getPivot().clone();
		const tool = new AnnotationTool(viewer);

		const annotation = tool.startInsertion({ title: 'Point of View', pov: true });

		expect(annotation.hasView()).toBe(true);
		expect(annotation.cameraPosition?.distanceTo(viewer.scene.view.position)).toBeLessThan(1e-9);
		expect(annotation.cameraTarget?.distanceTo(expectedTarget)).toBeLessThan(1e-9);
		expect(annotation.scene).toBe(viewer.scene);
		viewer.dispatchEvent({ type: 'cancel_insertions' });
	});

	it('applies the global annotation switch to the scene annotation graph', () => {
		const viewer = new PovViewer();
		const tool = new AnnotationTool(viewer);
		const annotation = tool.startInsertion({ title: 'Annotation' });
		annotation.display = true;

		viewer.showAnnotations = false;
		tool.applyAnnotationsVisibility();
		expect(annotation.visible).toBe(false);
		expect((annotation.domElement as HTMLElement).style.display).toBe('none');

		viewer.showAnnotations = true;
		tool.applyAnnotationsVisibility();
		expect(annotation.visible).toBe(true);
		expect((annotation.domElement as HTMLElement).style.display).toBe('');
		viewer.dispatchEvent({ type: 'cancel_insertions' });
	});
});
