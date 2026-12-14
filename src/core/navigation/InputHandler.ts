import * as THREE from 'three';
import { Utils } from '../utils/Utils.js';
import { EventDispatcher } from '../EventDispatcher.js';

const TOUCH_LONG_PRESS_MS = 600;
const TOUCH_SLOP_PX = 10;

const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

interface DeleteGuardTarget {
	tagName?: unknown;
	isContentEditable?: unknown;
	closest?: (selector: string) => unknown;
}

/** True when a Delete/Backspace key event originates in a text-entry surface. */
export function isTextEntryTarget(target: unknown): boolean {
	if (!target || typeof target !== 'object') return false;

	const candidate = target as DeleteGuardTarget;
	const tagName = typeof candidate.tagName === 'string' ? candidate.tagName.toLowerCase() : '';
	if (tagName === 'input' || tagName === 'textarea' || tagName === 'select') {
		return true;
	}
	if (candidate.isContentEditable === true) {
		return true;
	}
	if (typeof candidate.closest === 'function') {
		try {
			return Boolean(candidate.closest(TEXT_ENTRY_SELECTOR));
		} catch {
			return false;
		}
	}
	return false;
}

/**
 * Delete/Backspace guard shared by the viewer key handler: text entry wins, and
 * a tool-owned drag (insertion or marker drag) keeps the key for itself.
 */
export function canDeleteSelection(
	handler: { selection?: unknown[]; drag?: { object?: unknown } | null } | null | undefined,
	eventTarget?: unknown,
	activeElement?: unknown
): boolean {
	if (!handler || !Array.isArray(handler.selection) || handler.selection.length === 0) {
		return false;
	}
	if (handler.drag?.object) {
		return false;
	}
	if (isTextEntryTarget(eventTarget) || isTextEntryTarget(activeElement)) {
		return false;
	}
	return true;
}

interface SelectableObject extends THREE.Object3D {
	selected?: boolean;
}

interface TouchPressState {
	clientX: number;
	clientY: number;
	time: number;
	moved: boolean;
	longPressed: boolean;
}

export class InputHandler extends EventDispatcher {
	public viewer: any;
	public renderer: THREE.WebGLRenderer;
	public domElement: HTMLElement;
	private _enabled: boolean = true;

	public scene: any = null;
	public interactiveScenes: any[] = [];
	public interactiveObjects: Set<any> = new Set();
	public inputListeners: any[] = [];
	public blacklist: Set<any> = new Set();
	public cesiumControls: any = null;

	public drag: any = null;
	public mouse: THREE.Vector2 = new THREE.Vector2(0, 0);

	public selection: any[] = [];
	public selectableObjects: Set<SelectableObject> = new Set();
	public hoveredElements: any[] = [];
	public hoveredElement: any = null;
	public pressedKeys: Record<number, boolean> = {};

	public wheelDelta: number = 0;
	public speed: number = 1;
	public logMessages: boolean = false;
	public viewStart: any = null;

	private touchMouse: boolean = false;
	private selectableListeners: Map<SelectableObject, { select: () => void; deselect: () => void }> = new Map();
	private selectionOutlines: Map<THREE.Object3D, THREE.BoxHelper> = new Map();
	private touchPress: TouchPressState | null = null;
	private touchPressTimer: ReturnType<typeof setTimeout> | null = null;
	private touchCancelAttached: boolean = false;
	private readonly onTouchCancelListener: (e: TouchEvent) => void;

	constructor(viewer: any) {
		super();

		this.viewer = viewer;
		this.renderer = viewer.renderer;
		this.domElement = this.renderer.domElement;

		if (this.domElement.tabIndex === -1) {
			this.domElement.tabIndex = 2222;
		}

		this.domElement.addEventListener('contextmenu', (event: MouseEvent) => { event.preventDefault(); }, false);
		this.domElement.addEventListener('click', this.onMouseClick.bind(this), false);
		this.domElement.addEventListener('mousedown', this.onMouseDown.bind(this), false);
		this.domElement.addEventListener('mouseup', this.onMouseUp.bind(this), false);
		this.domElement.addEventListener('mousemove', this.onMouseMove.bind(this), false);
		this.domElement.addEventListener('mousewheel', this.onMouseWheel.bind(this), false);
		this.domElement.addEventListener('DOMMouseScroll', this.onMouseWheel.bind(this), false);
		this.domElement.addEventListener('dblclick', this.onDoubleClick.bind(this));
		this.domElement.addEventListener('keydown', this.onKeyDown.bind(this));
		this.domElement.addEventListener('keyup', this.onKeyUp.bind(this));
		this.domElement.addEventListener('touchstart', this.onTouchStart.bind(this));
		this.domElement.addEventListener('touchend', this.onTouchEnd.bind(this));
		this.domElement.addEventListener('touchmove', this.onTouchMove.bind(this));
		this.onTouchCancelListener = (e: TouchEvent) => this.onTouchCancel(e);

		this.viewer.addEventListener?.('update', () => this.updateSelectionOutlines());
	}

	/** Disabling the handler (including viewer destroy) drops any pending press. */
	public get enabled(): boolean {
		return this._enabled;
	}

	public set enabled(value: boolean) {
		this._enabled = value;
		if (!value) {
			this.cancelTouchPress();
			this.drag = null;
			this.hoveredElements = [];
		}
	}

	public addInputListener(listener: any): void {
		this.inputListeners.push(listener);
	}

	public removeInputListener(listener: any): void {
		this.inputListeners = this.inputListeners.filter(e => e !== listener);
	}

	public getSortedListeners(): any[] {
		return this.inputListeners.filter((listener) => listener.enabled !== false).slice().sort((a, b) => {
			const ia = (a.importance !== undefined) ? a.importance : 0;
			const ib = (b.importance !== undefined) ? b.importance : 0;
			return ib - ia;
		});
	}

	public onTouchStart(e: TouchEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onTouchStart');
		e.preventDefault();
		this.domElement.focus?.({ preventScroll: true });

		this.cancelTouchPress();
		this.touchMouse = e.touches.length === 1;

		if (this.touchMouse) {
			const touch = e.touches[0];
			const rect = this.domElement.getBoundingClientRect();
			const x = touch.pageX - rect.left;
			const y = touch.pageY - rect.top;
			this.mouse.set(x, y);

			this.touchPress = {
				clientX: touch.clientX,
				clientY: touch.clientY,
				time: e.timeStamp,
				moved: false,
				longPressed: false,
			};

			// Legacy WebODM touch-to-mouse: a single finger drives the normal
			// left-button flow. A tool may already own the drag; mousedown keeps
			// it, so the object still receives drag/drop.
			this.dispatchSyntheticMouse('mousemove', touch.clientX, touch.clientY, 0, 0);
			this.dispatchSyntheticMouse('mousedown', touch.clientX, touch.clientY, 0, 1);
			this.attachTouchCancelListener();
			this.scheduleLongPress();
		}

		for (const inputListener of this.getSortedListeners()) {
			inputListener.dispatchEvent({
				type: e.type,
				touches: e.touches,
				changedTouches: e.changedTouches,
			});
		}
	}

	public onTouchEnd(e: TouchEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onTouchEnd');
		e.preventDefault();

		const press = this.touchPress;
		this.clearLongPressTimer();

		if (this.touchMouse && press) {
			this.touchPress = null;
			this.touchMouse = false;
			this.detachTouchCancelListener();

			if (e.touches.length === 0) {
				const changed = e.changedTouches.length > 0 ? e.changedTouches[0] : null;
				const clientX = press.moved && changed ? changed.clientX : press.clientX;
				const clientY = press.moved && changed ? changed.clientY : press.clientY;
				const hold = press.longPressed ||
					(!press.moved && e.timeStamp - press.time >= TOUCH_LONG_PRESS_MS);

				if (!press.longPressed) {
					if (hold) {
						this.dispatchSyntheticMouse('mousedown', clientX, clientY, 2, 2);
						this.dispatchSyntheticMouse('mouseup', clientX, clientY, 2, 0);
					} else {
						this.dispatchSyntheticMouse('mouseup', clientX, clientY, 0, 0);
					}
				}
			}

			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: e.type,
					touches: e.touches,
					changedTouches: e.changedTouches,
				});
			}
			return;
		}

		if (this.drag?.object) {
			this.drag.object.dispatchEvent({
				type: 'drop',
				drag: this.drag,
				viewer: this.viewer,
			});
		} else {
			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: 'drop',
					drag: this.drag,
					viewer: this.viewer,
				});
			}
		}

		this.drag = null;

		for (const inputListener of this.getSortedListeners()) {
			inputListener.dispatchEvent({
				type: e.type,
				touches: e.touches,
				changedTouches: e.changedTouches,
			});
		}
	}

	public onTouchMove(e: TouchEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onTouchMove');
		e.preventDefault();

		const press = this.touchPress;
		if (this.touchMouse && press && e.touches.length > 0) {
			const touch = e.touches[0];

			if (!press.moved && Math.hypot(
				touch.clientX - press.clientX,
				touch.clientY - press.clientY
			) > TOUCH_SLOP_PX) {
				press.moved = true;
				this.clearLongPressTimer();
			}

			if (!press.longPressed) {
				this.dispatchSyntheticMouse('mousemove', touch.clientX, touch.clientY, 0, 1);
			}
		} else if (e.touches.length === 1) {
			const rect = this.domElement.getBoundingClientRect();
			const x = e.touches[0].pageX - rect.left;
			const y = e.touches[0].pageY - rect.top;
			this.mouse.set(x, y);

			if (this.drag) {
				this.drag.mouse = 1;
				this.drag.lastDrag.x = x - this.drag.end.x;
				this.drag.lastDrag.y = y - this.drag.end.y;
				this.drag.end.set(x, y);

				if (this.drag.object) {
					if (this.logMessages) console.log(this.constructor.name + ': drag: ' + this.drag.object.name);
					this.drag.object.dispatchEvent({
						type: 'drag',
						drag: this.drag,
						viewer: this.viewer,
					});
				} else {
					if (this.logMessages) console.log(this.constructor.name + ': drag: ');
					for (const inputListener of this.getSortedListeners()) {
						inputListener.dispatchEvent({
							type: 'drag',
							drag: this.drag,
							viewer: this.viewer,
						});
					}
				}
			}
		}

		for (const inputListener of this.getSortedListeners()) {
			inputListener.dispatchEvent({
				type: e.type,
				touches: e.touches,
				changedTouches: e.changedTouches,
			});
		}
	}

	public onKeyDown(e: KeyboardEvent): void {
		if (this.logMessages) console.log(this.constructor.name + ': onKeyDown');

		// Deletion is owned by the viewer key handler (Delete/Backspace guard);
		// this handler only reports keyboard state for navigation/controls.
		this.dispatchEvent({
			type: 'keydown',
			keyCode: e.keyCode,
			event: e,
		});

		this.pressedKeys[e.keyCode] = true;
	}

	public onKeyUp(e: KeyboardEvent): void {
		if (this.logMessages) console.log(this.constructor.name + ': onKeyUp');
		delete this.pressedKeys[e.keyCode];
		e.preventDefault();
	}

	public onDoubleClick(e: MouseEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onDoubleClick');

		let consumed = false;
		for (const hovered of this.hoveredElements) {
			if (hovered._listeners && hovered._listeners['dblclick']) {
				hovered.object.dispatchEvent({
					type: 'dblclick',
					mouse: this.mouse,
					object: hovered.object,
				});
				consumed = true;
				break;
			}
		}

		if (!consumed) {
			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: 'dblclick',
					mouse: this.mouse,
					object: null,
				});
			}
		}

		e.preventDefault();
	}

	public onMouseClick(e: MouseEvent): void {
		if (this.logMessages) console.log(this.constructor.name + ': onMouseClick');
		e.preventDefault();
	}

	public onMouseDown(e: MouseEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onMouseDown');
		e.preventDefault();
		// preventDefault() suppresses implicit focus; focus explicitly so the
		// viewer-scoped Delete handler can tell which viewer owns the keyboard.
		this.domElement.focus?.({ preventScroll: true });

		let consumed = false;
		const consume = () => { consumed = true; return true; };

		if (this.hoveredElements.length === 0) {
			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: 'mousedown',
					viewer: this.viewer,
					mouse: this.mouse,
				});
			}
		} else {
			for (const hovered of this.hoveredElements) {
				const object = hovered.object;
				object.dispatchEvent({
					type: 'mousedown',
					viewer: this.viewer,
					consume: consume,
				});

				if (consumed) {
					break;
				}
			}
		}

		if (!this.drag) {
			const target = this.hoveredElements.find(el => (
				el.object._listeners &&
				el.object._listeners['drag'] &&
				el.object._listeners['drag'].length > 0
			));

			if (target) {
				this.startDragging(target.object, { location: target.point });
			} else {
				this.startDragging(null);
			}
		}

		if (this.scene) {
			this.viewStart = this.scene.view.clone();
		}
	}

	public onMouseUp(e: MouseEvent): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onMouseUp');
		e.preventDefault();

		const noMovement = this.getNormalizedDrag().length() === 0;
		// Only a stationary press selects. Object drags and tool insertions move
		// beyond this threshold (insertion drags start at the tool button, so their
		// start point differs from the placement click).
		const dragDistance = this.drag ? this.drag.start.distanceTo(this.drag.end) : 0;
		const stationary = noMovement || dragDistance <= 2;

		let consumed = false;
		const consume = () => { consumed = true; return true; };

		if (this.hoveredElements.length === 0) {
			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: 'mouseup',
					viewer: this.viewer,
					mouse: this.mouse,
					consume: consume,
				});

				if (consumed) {
					break;
				}
			}
		} else {
			const hovered = this.hoveredElements
				.map(el => el.object)
				.find(obj => (obj._listeners && obj._listeners['mouseup']));
			if (hovered) {
				hovered.dispatchEvent({
					type: 'mouseup',
					viewer: this.viewer,
					consume: consume,
				});
			}
		}

		if (this.drag) {
			if (this.drag.object) {
				if (this.logMessages) console.log(`${this.constructor.name}: drop ${this.drag.object.name}`);
				this.drag.object.dispatchEvent({
					type: 'drop',
					drag: this.drag,
					viewer: this.viewer,
				});
			} else {
				for (const inputListener of this.getSortedListeners()) {
					inputListener.dispatchEvent({
						type: 'drop',
						drag: this.drag,
						viewer: this.viewer,
					});
				}
			}

			const clicked = this.hoveredElements.map(h => h.object).find(v => v === this.drag.object) !== undefined;
			if (clicked) {
				if (this.logMessages) console.log(`${this.constructor.name}: click ${this.drag.object.name}`);
				this.drag.object.dispatchEvent({
					type: 'click',
					viewer: this.viewer,
					consume: consume,
				});
			}

			this.drag = null;
		}

		if (this.cesiumControls) {
			this.cesiumControls.setToolActive(false);
		}

		if (!consumed) {
			if (e.button === 0) { // THREE.MOUSE.LEFT
				if (stationary) {
					// Raycast hits are child marker spheres; select the nearest
					// ancestor that registered a `select` listener.
					let selObj = null;
					for (const hovered of this.hoveredElements) {
						selObj = this.findSelectableAncestor(hovered.object);
						if (selObj) break;
					}

					if (selObj) {

						if (this.isSelected(selObj)) {
							this.selection
								.filter(el => el !== selObj)
								.forEach(el => this.toggleSelection(el));
						} else {
							this.deselectAll();
							this.toggleSelection(selObj);
						}
					} else {
						this.deselectAll();
					}
				}
			} else if (e.button === 2 && noMovement) { // THREE.MOUSE.RIGHT
				this.deselectAll();
			}
		}
	}

	public onMouseMove(e: MouseEvent): void {
		e.preventDefault();

		const rect = this.domElement.getBoundingClientRect();
		const x = e.clientX - rect.left;
		const y = e.clientY - rect.top;
		this.mouse.set(x, y);

		const hoveredElements = this.getHoveredElements();
		if (hoveredElements.length > 0) {
			const names = hoveredElements.map(h => h.object.name).join(', ');
			if (this.logMessages) console.log(`${this.constructor.name}: onMouseMove; hovered: '${names}'`);
		}

		if (this.drag) {
			this.drag.mouse = e.buttons;
			this.drag.lastDrag.x = x - this.drag.end.x;
			this.drag.lastDrag.y = y - this.drag.end.y;
			this.drag.end.set(x, y);

			if (this.drag.object) {
				if (this.logMessages) console.log(this.constructor.name + ': drag: ' + this.drag.object.name);
				this.drag.object.dispatchEvent({
					type: 'drag',
					drag: this.drag,
					viewer: this.viewer,
				});
			} else {
				if (this.logMessages) console.log(this.constructor.name + ': drag: ');
				let dragConsumed = false;
				for (const inputListener of this.getSortedListeners()) {
					inputListener.dispatchEvent({
						type: 'drag',
						drag: this.drag,
						viewer: this.viewer,
						consume: () => { dragConsumed = true; },
					});

					if (dragConsumed) {
						break;
					}
				}
			}
		} else {
			const curr = hoveredElements.length > 0 ? hoveredElements[0].object : null;
			const prev = this.hoveredElements.length > 0 ? this.hoveredElements[0].object : null;

			if (curr !== prev) {
				if (curr) {
					if (this.logMessages) console.log(`${this.constructor.name}: mouseover: ${curr.name}`);
					curr.dispatchEvent({
						type: 'mouseover',
						object: curr,
					});
				}
				if (prev) {
					if (this.logMessages) console.log(`${this.constructor.name}: mouseleave: ${prev.name}`);
					prev.dispatchEvent({
						type: 'mouseleave',
						object: prev,
					});
				}
			}

			if (hoveredElements.length > 0) {
				const object = hoveredElements
					.map(el => el.object)
					.find(obj => (obj._listeners && obj._listeners['mousemove']));

				if (object) {
					object.dispatchEvent({
						type: 'mousemove',
						object: object,
					});
				}
			}
		}

		this.hoveredElements = hoveredElements;
		this.hoveredElement = hoveredElements.length > 0 ? hoveredElements[0] : null;
	}

	public onMouseWheel(e: any): void {
		if (!this.enabled) return;
		if (this.logMessages) console.log(this.constructor.name + ': onMouseWheel');

		e.preventDefault();

		let delta = 0;
		if (e.wheelDelta !== undefined) {
			delta = e.wheelDelta;
		} else if (e.detail !== undefined) {
			delta = -e.detail;
		}

		const ndelta = Math.sign(delta);

		if (this.hoveredElement) {
			this.hoveredElement.object.dispatchEvent({
				type: 'mousewheel',
				delta: ndelta,
				object: this.hoveredElement.object,
			});
		} else {
			for (const inputListener of this.getSortedListeners()) {
				inputListener.dispatchEvent({
					type: 'mousewheel',
					delta: ndelta,
					object: null,
				});
			}
		}
	}

	public startDragging(object: any, args: any = null): void {
		const name = object ? object.name : 'no name';
		if (this.logMessages) console.log(`${this.constructor.name}: startDragging: '${name}'`);

		this.drag = {
			start: this.mouse.clone(),
			end: this.mouse.clone(),
			lastDrag: new THREE.Vector2(0, 0),
			startView: this.scene ? this.scene.view.clone() : null,
			object: object,
		};

		if (args) {
			for (const key of Object.keys(args)) {
				this.drag[key] = args[key];
			}
		}

		if (this.cesiumControls && object) {
			this.cesiumControls.setToolActive(true);
		}
	}

	public setCesiumMode(cesiumControls: any): void {
		this.cesiumControls = cesiumControls;
	}

	public getMousePointCloudIntersection(_mouse?: any): any {
		return Utils.getMousePointCloudIntersection(
			this.mouse,
			this.scene.getActiveCamera(),
			this.viewer,
			this.scene.pointclouds
		);
	}

	/**
	 * Makes an Object3D pickable on the canvas and gives it a `selected` flag plus
	 * a lightweight yellow outline. The object must be a child of an interactive
	 * scene; non-Object3D annotations (HTML overlays) are not registrable.
	 */
	public registerSelectable(object: SelectableObject): void {
		if (!object || this.selectableObjects.has(object)) return;

		const select = () => {
			object.selected = true;
			this.updateSelectionOutline(object);
		};
		const deselect = () => {
			object.selected = false;
			this.removeSelectionOutline(object);
		};

		object.addEventListener('select', select);
		object.addEventListener('deselect', deselect);
		this.selectableListeners.set(object, { select, deselect });
		this.selectableObjects.add(object);
	}

	public unregisterSelectable(object: SelectableObject): void {
		if (!object) return;
		const listeners = this.selectableListeners.get(object);
		if (listeners) {
			object.removeEventListener('select', listeners.select);
			object.removeEventListener('deselect', listeners.deselect);
			this.selectableListeners.delete(object);
		}
		this.selectableObjects.delete(object);
		this.removeSelectionOutline(object);
		object.selected = false;
		if (this.isSelected(object)) {
			this.deselect(object);
		}
	}

	public updateSelectionOutline(object: THREE.Object3D): void {
		if (!(object instanceof THREE.Object3D)) return;

		// Some scene objects (screen-space polygon clips) own their selection
		// visual and expose it as `outline`; a world BoxHelper would be wrong.
		const customOutline = (object as THREE.Object3D & { outline?: unknown }).outline;
		if (customOutline instanceof THREE.Object3D) return;

		let helper = this.selectionOutlines.get(object);
		if (!helper) {
			helper = new THREE.BoxHelper(object, 0xffff00);
			helper.name = 'selection_outline';
			const material = helper.material as THREE.LineBasicMaterial;
			material.depthTest = false;
			material.transparent = true;
			material.opacity = 0.9;
			helper.renderOrder = 999;
			this.selectionOutlines.set(object, helper);
		}

		const parent = object.parent;
		if (parent && helper.parent !== parent) {
			parent.add(helper);
		}
		helper.update();
	}

	public removeSelectionOutline(object: THREE.Object3D): void {
		const helper = this.selectionOutlines.get(object);
		if (!helper) return;
		this.selectionOutlines.delete(object);
		helper.removeFromParent?.();
		helper.geometry?.dispose?.();
		(helper.material as THREE.Material)?.dispose?.();
	}

	public updateSelectionOutlines(): void {
		for (const object of this.selection) {
			if (!(object instanceof THREE.Object3D)) continue;
			if (!this.selectionOutlines.has(object) || object.parent) {
				this.updateSelectionOutline(object);
			}
		}
	}

	/** Walks up from a raycast hit (e.g. a marker sphere) to its selectable owner. */
	private findSelectableAncestor(object: any): any {
		let node = object;
		while (node) {
			if (node._listeners && node._listeners['select']) return node;
			node = node.parent;
		}
		return null;
	}

	public toggleSelection(object: any): void {
		const oldSelection = this.selection.slice();
		const index = this.selection.indexOf(object);

		if (index === -1) {
			this.selection.push(object);
			object.dispatchEvent({ type: 'select' });
		} else {
			this.selection.splice(index, 1);
			object.dispatchEvent({ type: 'deselect' });
		}

		this.dispatchEvent({
			type: 'selection_changed',
			oldSelection: oldSelection,
			selection: this.selection,
		});
	}

	public deselect(object: any): void {
		const oldSelection = this.selection.slice();
		const index = this.selection.indexOf(object);

		if (index >= 0) {
			this.selection.splice(index, 1);
			object.dispatchEvent({ type: 'deselect' });

			this.dispatchEvent({
				type: 'selection_changed',
				oldSelection: oldSelection,
				selection: this.selection,
			});
		}
	}

	public deselectAll(): void {
		for (const object of this.selection) {
			object.dispatchEvent({ type: 'deselect' });
			if (object instanceof THREE.Object3D) {
				this.removeSelectionOutline(object);
			}
		}

		const oldSelection = this.selection.slice();

		if (this.selection.length > 0) {
			this.selection = [];
			this.dispatchEvent({
				type: 'selection_changed',
				oldSelection: oldSelection,
				selection: this.selection,
			});
		}
	}

	public isSelected(object: any): boolean {
		return this.selection.indexOf(object) !== -1;
	}

	public registerInteractiveObject(object: any): void {
		this.interactiveObjects.add(object);
	}

	public removeInteractiveObject(object: any): void {
		this.interactiveObjects.delete(object);
	}

	public registerInteractiveScene(scene: any): void {
		if (this.interactiveScenes.indexOf(scene) === -1) {
			this.interactiveScenes.push(scene);
		}
	}

	public unregisterInteractiveScene(scene: any): void {
		const index = this.interactiveScenes.indexOf(scene);
		if (index > -1) {
			this.interactiveScenes.splice(index, 1);
		}
	}

	public getHoveredElement(): any {
		const hoveredElements = this.getHoveredElements();
		return hoveredElements.length > 0 ? hoveredElements[0] : null;
	}

	public getHoveredElements(): any[] {
		if (!this.scene) return [];

		const scenes = this.interactiveScenes.concat(this.scene.scene);
		const interactableListeners = ['mouseup', 'mousemove', 'mouseover', 'mouseleave', 'drag', 'drop', 'click', 'select', 'deselect'];
		const interactables: THREE.Object3D[] = [];

		for (const scene of scenes) {
			if (!scene) continue;
			scene.traverseVisible((node: any) => {
				if (node._listeners && node.visible && !this.blacklist.has(node)) {
					const hasInteractableListener = interactableListeners.some(e => node._listeners[e] !== undefined);
					if (hasInteractableListener) {
						interactables.push(node);
					}
				}
			});
		}

		const camera = this.scene.getActiveCamera();
		if (!camera) return [];

		const ray = Utils.mouseToRay(this.mouse, camera, this.domElement.clientWidth, this.domElement.clientHeight);

		const raycaster = new THREE.Raycaster();
		raycaster.ray.set(ray.origin, ray.direction);
		(raycaster.params as any).Line = { threshold: 0.2 };

		const intersections = raycaster.intersectObjects(interactables.filter(o => o.visible), false);
		return intersections;
	}

	public setScene(scene: any): void {
		this.cancelTouchPress();
		this.deselectAll();
		this.scene = scene;

		// Outlines lived in a tool scene that belongs to the previous scene.
		for (const object of this.selectionOutlines.keys()) {
			this.removeSelectionOutline(object);
		}
	}

	/**
	 * Cancels a pending long press and its timer. Called when the gesture ends,
	 * moves beyond the slop, is cancelled, the scene changes or the handler is
	 * disabled (viewer destroy).
	 */
	public cancelTouchPress(): void {
		this.clearLongPressTimer();
		this.detachTouchCancelListener();
		this.touchPress = null;
		this.touchMouse = false;
	}

	/** Removes the touch-cancel listener and pending press timer. */
	public destroy(): void {
		this.cancelTouchPress();
		this._enabled = false;
	}

	public onTouchCancel(e: TouchEvent): void {
		if (this.logMessages) console.log(this.constructor.name + ': onTouchCancel');
		e.preventDefault();

		this.cancelTouchPress();

		if (this.drag) {
			if (this.drag.object) {
				this.drag.object.dispatchEvent({
					type: 'drop',
					drag: this.drag,
					viewer: this.viewer,
				});
			} else {
				for (const inputListener of this.getSortedListeners()) {
					inputListener.dispatchEvent({
						type: 'drop',
						drag: this.drag,
						viewer: this.viewer,
					});
				}
			}
			this.drag = null;
		}

		for (const inputListener of this.getSortedListeners()) {
			inputListener.dispatchEvent({
				type: e.type,
				touches: e.touches,
				changedTouches: e.changedTouches,
			});
		}
	}

	private attachTouchCancelListener(): void {
		if (!this.touchCancelAttached) {
			this.domElement.addEventListener('touchcancel', this.onTouchCancelListener);
			this.touchCancelAttached = true;
		}
	}

	private detachTouchCancelListener(): void {
		if (this.touchCancelAttached) {
			this.domElement.removeEventListener('touchcancel', this.onTouchCancelListener);
			this.touchCancelAttached = false;
		}
	}

	private clearLongPressTimer(): void {
		if (this.touchPressTimer !== null) {
			clearTimeout(this.touchPressTimer);
			this.touchPressTimer = null;
		}
	}

	private scheduleLongPress(): void {
		const press = this.touchPress;
		if (!this.enabled || press === null || this.touchPressTimer !== null) {
			return;
		}

		this.touchPressTimer = setTimeout(() => {
			this.touchPressTimer = null;
			if (this.touchPress !== press || press.moved || !this.enabled) {
				return;
			}

			press.longPressed = true;
			this.dispatchSyntheticMouse('mousedown', press.clientX, press.clientY, 2, 2);
			this.dispatchSyntheticMouse('mouseup', press.clientX, press.clientY, 2, 0);
		}, TOUCH_LONG_PRESS_MS);
	}

	private dispatchSyntheticMouse(
		type: 'mousedown' | 'mousemove' | 'mouseup',
		clientX: number,
		clientY: number,
		button: number,
		buttons: number
	): void {
		const MouseEventCtor = this.domElement.ownerDocument?.defaultView?.MouseEvent;
		if (!MouseEventCtor) {
			return;
		}

		this.domElement.dispatchEvent(new MouseEventCtor(type, {
			bubbles: true,
			cancelable: true,
			clientX,
			clientY,
			button,
			buttons,
		}));
	}

	public update(_delta?: number): void {}

	public getNormalizedDrag(): THREE.Vector2 {
		if (!this.drag) {
			return new THREE.Vector2(0, 0);
		}

		const diff = new THREE.Vector2().subVectors(this.drag.end, this.drag.start);
		diff.x = diff.x / this.domElement.clientWidth;
		diff.y = diff.y / this.domElement.clientHeight;

		return diff;
	}

	public getNormalizedLastDrag(): THREE.Vector2 {
		if (!this.drag) {
			return new THREE.Vector2(0, 0);
		}

		const lastDrag = this.drag.lastDrag.clone();
		lastDrag.x = lastDrag.x / this.domElement.clientWidth;
		lastDrag.y = lastDrag.y / this.domElement.clientHeight;

		return lastDrag;
	}
}
