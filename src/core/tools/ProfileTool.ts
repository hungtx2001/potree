import * as THREE from 'three';
import { Profile } from './Profile.js';
import { Utils } from '../utils/Utils.js';
import { EventDispatcher } from '../EventDispatcher.js';

interface ActiveProfileInsertion {
	profile: Profile;
	cancel: () => void;
	ended: boolean;
}

export class ProfileTool extends EventDispatcher {
	viewer: any;
	renderer: any;
	scene: THREE.Scene;
	light: THREE.PointLight;
	onRemove: (e: any) => void;
	onAdd: (e: any) => void;
	activeInsertion: ActiveProfileInsertion | null = null;
	private _destroyed: boolean = false;
	private _boundUpdate: (e?: any) => void;
	private _boundRender: (e?: any) => void;
	private _boundSceneChange: (e?: any) => void;
	private _onCancelInsertions: () => void;

	constructor(viewer: any) {
		super();

		this.viewer = viewer;
		this.renderer = viewer.renderer;

		this.addEventListener('start_inserting_profile', () => {
			this.viewer.dispatchEvent({
				type: 'cancel_insertions'
			});
		});

		this.scene = new THREE.Scene();
		this.scene.name = 'scene_profile';
		this.light = new THREE.PointLight(0xffffff, 1.0);
		this.scene.add(this.light);

		this.viewer.inputHandler?.registerInteractiveScene(this.scene);

		this.onRemove = (e: any) => {
			this.scene.remove(e.profile);
			// A removed completed profile has no owner left to release its buffers or
			// marker listeners; dispose is idempotent with the incomplete-profile path.
			e.profile?.dispose?.();
		};
		this.onAdd = (e: any) => {
			e.profile?.rebuild?.();
			this.scene.add(e.profile);
		};

		if (viewer.scene?.profiles) {
			for (const profile of viewer.scene.profiles) {
				this.onAdd({ profile });
			}
		}

		this._boundUpdate = () => this.update();
		this._boundRender = () => this.render();
		this._boundSceneChange = (e: any) => this.onSceneChange(e);

		viewer.addEventListener('update', this._boundUpdate);
		viewer.addEventListener('render.pass.perspective_overlay', this._boundRender);
		viewer.addEventListener('scene_changed', this._boundSceneChange);

		// `Viewer.destroy()` dispatches cancel_insertions before dropping the scene;
		// tear the tool (and its completed profiles) down even with no insertion active.
		this._onCancelInsertions = () => {
			if (this.viewer?._isDestroyed) this.destroy();
		};
		viewer.addEventListener('cancel_insertions', this._onCancelInsertions);

		viewer.scene?.addEventListener('profile_added', this.onAdd);
		viewer.scene?.addEventListener('profile_removed', this.onRemove);
	}

	onSceneChange(e: any): void {
		if (e.oldScene) {
			e.oldScene.removeEventListener('profile_added', this.onAdd);
			e.oldScene.removeEventListener('profile_removed', this.onRemove);
		}

		// The overlay mirrors the active scene only; stale meshes from the previous
		// scene must not survive the swap, and profiles already in the new scene never
		// emitted profile_added for this tool. Detach only: the retired scene still
		// owns its profiles, so disposing here would make A->B->A dereference cleared
		// spheres. Disposal happens on explicit removal or Viewer teardown.
		for (let i = this.scene.children.length - 1; i >= 0; i--) {
			const child = this.scene.children[i];
			if (child instanceof Profile) this.scene.remove(child);
		}
		for (const profile of e.scene?.profiles ?? []) {
			profile.rebuild?.();
			this.scene.add(profile);
		}
		e.scene?.addEventListener('profile_added', this.onAdd);
		e.scene?.addEventListener('profile_removed', this.onRemove);
	}

	/** Cancel the active insertion, removing only an incomplete profile. */
	cancel(): void {
		this.activeInsertion?.cancel();
	}

	/** Detach every listener; safe to call more than once. */
	destroy(): void {
		if (this._destroyed) return;
		this._destroyed = true;
		this.cancel();

		this.viewer?.removeEventListener?.('update', this._boundUpdate);
		this.viewer?.removeEventListener?.('render.pass.perspective_overlay', this._boundRender);
		this.viewer?.removeEventListener?.('scene_changed', this._boundSceneChange);
		this.viewer?.removeEventListener?.('cancel_insertions', this._onCancelInsertions);
		const scene = this.viewer?.scene;
		scene?.removeEventListener?.('profile_added', this.onAdd);
		scene?.removeEventListener?.('profile_removed', this.onRemove);
		this.viewer?.inputHandler?.unregisterInteractiveScene?.(this.scene);

		// Viewer teardown has no other owner for completed profiles' GPU resources.
		for (let i = this.scene.children.length - 1; i >= 0; i--) {
			const child = this.scene.children[i];
			if (child instanceof Profile) {
				this.scene.remove(child);
				child.dispose();
			}
		}
		this.scene.clear();
		this.activeInsertion = null;
	}

	startInsertion(args: { name?: string } = {}): Profile {
		if (this._destroyed) return null as unknown as Profile;
		this.cancel();

		const domElement = this.viewer.renderer.domElement;

		const profile = new Profile();
		profile.name = args.name || 'Profile';

		this.dispatchEvent({
			type: 'start_inserting_profile',
			profile
		});

		this.scene.add(profile);

		const insertion: ActiveProfileInsertion = {
			profile,
			cancel: () => {},
			ended: false,
		};
		const cancel: { callback: ((e?: any) => void) | null } = {
			callback: null
		};

		const insertionCallback = (e: MouseEvent) => {
			if (e.button === 0) { // MOUSE.LEFT
				if (profile.points.length <= 1) {
					const camera = this.viewer.scene.getActiveCamera();
					const distance = camera.position.distanceTo(profile.points[0]);
					const clientSize = this.viewer.renderer.getSize(new THREE.Vector2());
					const pr = Utils.projectedRadius(1, camera, distance, clientSize.width, clientSize.height);
					const width = (10 / pr);

					profile.setWidth(width);
				}

				profile.addMarker(profile.points[profile.points.length - 1].clone());

				this.viewer.inputHandler?.startDragging(
					profile.spheres[profile.spheres.length - 1]
				);
			} else if (e.button === 2) { // MOUSE.RIGHT
				if (cancel.callback) {
					cancel.callback();
				}
			}
		};

		cancel.callback = () => {
			if (insertion.ended) return;
			insertion.ended = true;
			if (this.viewer.inputHandler?.drag?.object && profile.spheres.includes(this.viewer.inputHandler.drag.object)) {
				this.viewer.inputHandler.drag = null;
			}
			// The trailing marker follows the cursor. Remove it before deciding whether
			// the insertion is a real profile, so a one-click profile is not reported as
			// complete just because marker_dropped fired while the placeholder existed.
			profile.removeMarker(profile.points.length - 1);
			domElement.removeEventListener('mouseup', insertionCallback, false);
			this.viewer.removeEventListener('cancel_insertions', cancel.callback);

			const complete = profile.points.length >= 2;
			if (!complete) {
				// Single owner for abandoned-profile cleanup: direct API consumers get the
				// same removal as the React toolbar, and only the in-progress profile is
				// removed. Completed profiles stay registered.
				this.scene.remove(profile);
				this.viewer.scene?.removeProfile?.(profile);
				profile.dispose?.();
			}

			if (this.activeInsertion === insertion) this.activeInsertion = null;
			profile.dispatchEvent({
				type: 'insertion_ended',
				profile,
				complete,
			});

			// viewer.destroy() dispatches cancel_insertions before releasing the scene;
			// drop our own viewer listeners while the viewer reference is still valid.
			if (this.viewer?._isDestroyed) this.destroy();
		};
		insertion.cancel = cancel.callback;
		this.activeInsertion = insertion;

		this.viewer.addEventListener('cancel_insertions', cancel.callback);
		domElement.addEventListener('mouseup', insertionCallback, false);

		profile.addMarker(new THREE.Vector3(0, 0, 0));
		this.viewer.inputHandler?.startDragging(
			profile.spheres[profile.spheres.length - 1]
		);

		this.viewer.scene?.addProfile(profile);

		return profile;
	}

	update(): void {
		if (this._destroyed) return;
		const camera = this.viewer.scene.getActiveCamera();
		const profiles = this.viewer.scene.profiles;
		const renderAreaSize = this.viewer.renderer.getSize(new THREE.Vector2());
		const clientWidth = renderAreaSize.width;
		const clientHeight = renderAreaSize.height;

		this.light.position.copy(camera.position);

		// make size independent of distance
		if (profiles) {
			for (const profile of profiles) {
				for (const sphere of profile.spheres) {
					const distance = camera.position.distanceTo(sphere.getWorldPosition(new THREE.Vector3()));
					const pr = Utils.projectedRadius(1, camera, distance, clientWidth, clientHeight);
					const scale = (15 / pr);
					sphere.scale.set(scale, scale, scale);
				}
			}
		}
	}

	render(): void {
		if (this._destroyed || !this.viewer?.renderer || this.scene.children.length === 0) return;
		this.viewer.renderer.render(this.scene, this.viewer.scene.getActiveCamera());
	}
}
