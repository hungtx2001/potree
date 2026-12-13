import * as THREE from 'three';
import { Annotation, AnnotationArgs } from './Annotation.js';
import { Utils } from '../utils/Utils.js';
import { EventDispatcher } from '../EventDispatcher.js';

export class AnnotationTool extends EventDispatcher {
	public viewer: any;
	public renderer: any;
	public sg: THREE.SphereGeometry;
	public sm: THREE.MeshNormalMaterial;
	public s: THREE.Mesh;

	constructor(viewer: any) {
		super();

		this.viewer = viewer;
		this.renderer = viewer.renderer;

		this.sg = new THREE.SphereGeometry(0.1);
		this.sm = new THREE.MeshNormalMaterial();
		this.s = new THREE.Mesh(this.sg, this.sm);

		this.addEventListener('start_inserting_annotation', () => {
			this.viewer.dispatchEvent({
				type: 'cancel_insertions'
			});
		});
	}

	startInsertion(args: AnnotationArgs = {}): Annotation {
		const domElement = this.viewer.renderer.domElement;

		const annotation = new Annotation({
			position: [589748.270, 231444.540, 753.675],
			title: 'Annotation Title',
			description: 'Annotation Description',
			...args
		});
		this.dispatchEvent({ type: 'start_inserting_annotation', annotation });

		const annotations = this.viewer.scene.annotations;
		annotations.add(annotation);

		const callbacks: { cancel: any; finish: any } = {
			cancel: null,
			finish: null,
		};
		let ended = false;
		// three's Mesh does not declare EventDispatcher, but InputHandler dispatches
		// onto this marker object at runtime.
		const marker = this.s as unknown as THREE.Mesh & {
			addEventListener(type: string, listener: (event: unknown) => void): void;
			removeEventListener(type: string, listener: (event: unknown) => void): void;
		};

		const insertionCallback = (e: MouseEvent) => {
			if (e.button === 0) {
				callbacks.finish();
			} else if (e.button === 2) {
				callbacks.cancel();
			}
		};

		callbacks.cancel = () => {
			if (ended) return;
			ended = true;
			if (this.viewer.inputHandler?.drag?.object === this.s) {
				this.viewer.inputHandler.drag = null;
			}
			annotations.remove(annotation);
			domElement.removeEventListener('mouseup', insertionCallback, true);
			this.viewer.removeEventListener('cancel_insertions', callbacks.cancel);
			// The viewer may already be destroyed during cleanup.
			this.viewer?.scene?.scene?.remove?.(this.s);
			marker.removeEventListener('drag', drag);
			marker.removeEventListener('drop', drop);
		};

		callbacks.finish = () => {
			if (ended) return;
			ended = true;
			domElement.removeEventListener('mouseup', insertionCallback, true);
			this.viewer.removeEventListener('cancel_insertions', callbacks.cancel);
		};

		domElement.addEventListener('mouseup', insertionCallback, true);
		this.viewer.addEventListener('cancel_insertions', callbacks.cancel);

		const drag = (e: any) => {
			const I = Utils.getMousePointCloudIntersection(
				e.drag.end,
				this.viewer.scene.getActiveCamera(),
				this.viewer,
				this.viewer.scene.pointclouds,
				{ pickClipped: true }
			);

			if (I) {
				this.s.position.copy(I.location);
				if (annotation.position) {
					annotation.position.copy(I.location);
				} else {
					annotation.position = I.location.clone();
				}
			}
		};

		const drop = () => {
			this.viewer.scene.scene.remove(this.s);
			marker.removeEventListener('drag', drag);
			marker.removeEventListener('drop', drop);
		};

		marker.addEventListener('drag', drag);
		marker.addEventListener('drop', drop);

		this.viewer.scene.scene.add(this.s);
		this.viewer.inputHandler.startDragging(this.s);

		return annotation;
	}

	update(): void {}

	render(): void {}
}
