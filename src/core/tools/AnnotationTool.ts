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
	private _onShowAnnotationsChanged: () => void;
	private _onSceneChanged: () => void;
	private _onCancelInsertions: () => void;
	private _destroyed: boolean = false;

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

		this._onShowAnnotationsChanged = () => this.applyAnnotationsVisibility();
		this._onSceneChanged = () => this.applyAnnotationsVisibility();
		this._onCancelInsertions = () => {
			if (this.viewer?._isDestroyed) this.destroy();
		};
		viewer.addEventListener('show_annotations_changed', this._onShowAnnotationsChanged);
		viewer.addEventListener('scene_changed', this._onSceneChanged);
		viewer.addEventListener('cancel_insertions', this._onCancelInsertions);
		this.applyAnnotationsVisibility();
	}

	/** Push `viewer.showAnnotations` into the active annotation graph. */
	applyAnnotationsVisibility(): void {
		const root = this.viewer?.scene?.annotations;
		root?.setAnnotationsShown?.(this.viewer.showAnnotations !== false);
	}

	destroy(): void {
		if (this._destroyed) return;
		this._destroyed = true;
		this.viewer?.removeEventListener?.('show_annotations_changed', this._onShowAnnotationsChanged);
		this.viewer?.removeEventListener?.('scene_changed', this._onSceneChanged);
		this.viewer?.removeEventListener?.('cancel_insertions', this._onCancelInsertions);
	}

	startInsertion(args: AnnotationArgs = {}): Annotation {
		const domElement = this.viewer.renderer.domElement;

		// A viewpoint annotation must carry the camera it was created from. Callers
		// normally pass both fields; fill whichever is missing so hasView() succeeds.
		let effectiveArgs = args;
		if (args.pov === true || args.title === 'Point of View') {
			const camera = this.viewer.scene?.getActiveCamera?.();
			const pivot = this.viewer.scene?.view?.getPivot?.();
			effectiveArgs = {
				...args,
				cameraPosition: args.cameraPosition ?? camera?.position?.clone?.(),
				cameraTarget: args.cameraTarget ?? (pivot instanceof THREE.Vector3 ? pivot : undefined),
			};
		}

		const annotation = new Annotation({
			position: [589748.270, 231444.540, 753.675],
			title: 'Annotation Title',
			description: 'Annotation Description',
			...effectiveArgs
		});
		this.dispatchEvent({ type: 'start_inserting_annotation', annotation });

		const annotations = this.viewer.scene.annotations;
		annotations.add(annotation);
		// `updateAnnotations` also assigns this each frame; set it now so a POV click
		// can restore the view before the first rendered frame.
		annotation.scene = this.viewer.scene;
		annotations.setAnnotationsShown?.(this.viewer.showAnnotations !== false);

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
