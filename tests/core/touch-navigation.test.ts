// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { InputHandler } from '../../src/core/navigation/InputHandler.js';
import { OrbitControls } from '../../src/core/navigation/OrbitControls.js';
import { Scene } from '../../src/core/Scene.js';
import type { EventRecord } from '../../src/core/EventDispatcher.js';

interface Point {
	clientX: number;
	clientY: number;
	pageX: number;
	pageY: number;
	identifier: number;
}

interface SyntheticMouse {
	type: string;
	button: number;
	buttons: number;
	clientX: number;
	clientY: number;
}

const LONG_PRESS_MS = 600;

function point(x: number, y: number, identifier = 1): Point {
	return { clientX: x, clientY: y, pageX: x, pageY: y, identifier };
}

function touchEvent(
	type: string,
	touches: Point[],
	timeStamp = 0,
	changedTouches: Point[] = touches
): EventRecord {
	return { type, touches, changedTouches, timeStamp, preventDefault: () => {} };
}

function makeCanvas(): HTMLCanvasElement {
	const canvas = document.createElement('canvas');
	Object.defineProperties(canvas, {
		clientWidth: { value: 800, configurable: true },
		clientHeight: { value: 600, configurable: true },
	});
	canvas.getBoundingClientRect = () => ({
		x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600,
		toJSON: () => ({}),
	});
	return canvas;
}

function makeInputHandler(): { handler: InputHandler; events: SyntheticMouse[]; canvas: HTMLCanvasElement } {
	const canvas = makeCanvas();
	const handler = new InputHandler({ renderer: { domElement: canvas }, scene: null });
	const events: SyntheticMouse[] = [];
	for (const type of ['mousedown', 'mousemove', 'mouseup']) {
		canvas.addEventListener(type, (event) => {
			const mouse = event as MouseEvent;
			events.push({
				type: mouse.type,
				button: mouse.button,
				buttons: mouse.buttons,
				clientX: mouse.clientX,
				clientY: mouse.clientY,
			});
		});
	}
	return { handler, events, canvas };
}

function asTouchEvent(event: EventRecord): TouchEvent {
	return event as unknown as TouchEvent;
}

function rightButton(events: SyntheticMouse[]): SyntheticMouse[] {
	return events.filter((event) => event.button === 2);
}

describe('InputHandler touch-to-mouse synthesis', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('emits mousedown/mouseup button 2 after a 600 ms one-finger press', () => {
		const { handler, events } = makeInputHandler();
		const press = point(120, 80);

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [press], 0)));
		expect(events.map((event) => [event.type, event.button])).toEqual([
			['mousemove', 0],
			['mousedown', 0],
		]);

		vi.advanceTimersByTime(LONG_PRESS_MS);

		const right = rightButton(events);
		expect(right.map((event) => event.type)).toEqual(['mousedown', 'mouseup']);
		expect(right[0]).toMatchObject({ buttons: 2, clientX: 120, clientY: 80 });
		expect(right[1]).toMatchObject({ buttons: 0, clientX: 120, clientY: 80 });

		handler.onTouchEnd(asTouchEvent(touchEvent('touchend', [], LONG_PRESS_MS, [press])));
		expect(rightButton(events)).toHaveLength(2);
		expect(events.filter((event) => event.type === 'mouseup')).toHaveLength(1);
	});

	it('does not emit a right click for a short tap', () => {
		const { handler, events } = makeInputHandler();
		const press = point(40, 40);

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [press], 0)));
		vi.advanceTimersByTime(150);
		handler.onTouchEnd(asTouchEvent(touchEvent('touchend', [], 150, [press])));

		expect(rightButton(events)).toHaveLength(0);
		expect(events.filter((event) => event.type === 'mouseup' && event.button === 0)).toHaveLength(1);
	});

	it('treats a press released after 600 ms as a right click even without a timer callback', () => {
		const { handler, events } = makeInputHandler();
		const press = point(10, 10);

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [press], 0)));
		// Explicit timestamps: fake timers are not advanced, the device clock is.
		handler.onTouchEnd(asTouchEvent(touchEvent('touchend', [], LONG_PRESS_MS, [press])));

		expect(rightButton(events).map((event) => event.type)).toEqual(['mousedown', 'mouseup']);
	});

	it('cancels the long press when the finger moves beyond the slop', () => {
		const { handler, events } = makeInputHandler();
		const press = point(100, 100);

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [press], 0)));
		vi.advanceTimersByTime(200);
		handler.onTouchMove(asTouchEvent(touchEvent('touchmove', [point(120, 100)], 200)));
		vi.advanceTimersByTime(1000);

		expect(rightButton(events)).toHaveLength(0);
		handler.onTouchEnd(asTouchEvent(touchEvent('touchend', [], 1200, [point(120, 100)])));
		expect(rightButton(events)).toHaveLength(0);
	});

	it('cancels a pending press on touchcancel, scene switch and destroy', () => {
		{
			const { handler, events, canvas } = makeInputHandler();
			handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(0, 0)], 0)));
			canvas.dispatchEvent(new Event('touchcancel'));
			vi.advanceTimersByTime(LONG_PRESS_MS * 2);
			expect(rightButton(events)).toHaveLength(0);
		}
		{
			const { handler, events } = makeInputHandler();
			handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(0, 0)], 0)));
			handler.setScene({ scene: new THREE.Scene() });
			vi.advanceTimersByTime(LONG_PRESS_MS * 2);
			expect(rightButton(events)).toHaveLength(0);
		}
		{
			const { handler, events } = makeInputHandler();
			handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(0, 0)], 0)));
			handler.destroy();
			vi.advanceTimersByTime(LONG_PRESS_MS * 2);
			expect(rightButton(events)).toHaveLength(0);
		}
	});

	it('detaches the touchcancel listener when the viewer disables the handler', () => {
		const { handler, canvas } = makeInputHandler();
		const received: string[] = [];
		handler.addInputListener({
			dispatchEvent: (event: EventRecord) => {
				if (event.type === 'touchcancel') received.push(event.type);
			},
		});

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(0, 0)], 0)));
		canvas.dispatchEvent(new Event('touchcancel'));
		expect(received).toHaveLength(1);

		// Viewer.destroy() only sets enabled=false; a retained canvas must not
		// reach the per-gesture touchcancel listener afterwards.
		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(0, 0)], 0)));
		handler.enabled = false;
		canvas.dispatchEvent(new Event('touchcancel'));
		expect(received).toHaveLength(1);
	});

	it('clears the press when a second finger starts a pinch', () => {
		const { handler, events } = makeInputHandler();

		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [point(100, 100)], 0)));
		handler.onTouchStart(asTouchEvent(touchEvent('touchstart', [
			point(100, 100), point(200, 100),
		], 100)));
		vi.advanceTimersByTime(LONG_PRESS_MS * 2);

		expect(rightButton(events)).toHaveLength(0);
	});
});

describe('OrbitControls two-finger pan while zooming', () => {
	function makeControls() {
		const canvas = makeCanvas();
		const scene = new Scene();
		const viewer = {
			renderer: { domElement: canvas },
			scene,
			setMoveSpeed: () => {},
		};
		const controls = new OrbitControls(viewer);
		controls.setScene(scene);
		return { controls, scene };
	}

	it('changes both radius and camera target when the fingers pinch and translate', () => {
		const { controls, scene } = makeControls();
		const pivotBefore = scene.view.getPivot().clone();

		controls.dispatchEvent(touchEvent('touchstart', [point(100, 100), point(200, 100)], 0));
		controls.dispatchEvent(touchEvent('touchmove', [point(100, 100), point(300, 100)], 16));
		controls.update(1);

		expect(scene.view.radius).toBeCloseTo(0.5, 10);
		expect(scene.view.getPivot().distanceTo(pivotBefore)).toBeGreaterThan(0.01);
	});

	it('keeps the target fixed for a symmetric pinch (zoom only)', () => {
		const { controls, scene } = makeControls();
		const pivotBefore = scene.view.getPivot().clone();

		controls.dispatchEvent(touchEvent('touchstart', [point(100, 100), point(300, 100)], 0));
		controls.dispatchEvent(touchEvent('touchmove', [point(150, 100), point(250, 100)], 16));
		controls.update(1);

		expect(scene.view.radius).toBeCloseTo(2, 10);
		expect(scene.view.getPivot().distanceTo(pivotBefore)).toBeLessThan(1e-10);
		expect(controls.panDelta.length()).toBe(0);
	});

	it('ignores two-finger gestures while disabled', () => {
		const { controls, scene } = makeControls();
		const pivotBefore = scene.view.getPivot().clone();
		controls.enabled = false;

		controls.dispatchEvent(touchEvent('touchstart', [point(100, 100), point(200, 100)], 0));
		controls.dispatchEvent(touchEvent('touchmove', [point(100, 100), point(300, 100)], 16));
		controls.update(1);

		expect(scene.view.radius).toBeCloseTo(1, 10);
		expect(scene.view.getPivot().distanceTo(pivotBefore)).toBeLessThan(1e-10);
	});
});
