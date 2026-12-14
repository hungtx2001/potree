import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { FloatingToolbar } from '../../src/viewer/ui/FloatingToolbar.js';

describe('vanilla FloatingToolbar', () => {
	let dom: JSDOM;
	let toolbar: FloatingToolbar;

	beforeEach(() => {
		dom = new JSDOM('<!doctype html><html><body></body></html>');
		Object.assign(globalThis, {
			window: dom.window,
			document: dom.window.document,
			CustomEvent: dom.window.CustomEvent,
			MouseEvent: dom.window.MouseEvent,
		});

		const viewer = {
			renderArea: dom.window.document.body,
			scene: { cameraMode: 0 },
			setCameraMode: (mode: number) => {
				viewer.scene.cameraMode = mode;
			},
			addEventListener() {},
			removeEventListener() {},
		};
		toolbar = new FloatingToolbar(viewer);
	});

	afterEach(() => {
		toolbar.destroy();
		dom.window.close();
	});

	it('renders icon-only controls with one shared stroke and tooltips', () => {
		const buttons = [...toolbar.element.querySelectorAll('button')];
		expect(buttons).toHaveLength(9);
		expect(toolbar.element.querySelectorAll('.potree-toolbar-label')).toHaveLength(0);
		expect(toolbar.element.getAttribute('role')).toBe('toolbar');

		const titles = buttons.map((button) => button.title);
		expect(titles).toEqual([
			'Toggle Sidebar',
			'Fit to Screen',
			'Top View',
			'Front View',
			'Switch to Orthographic (Currently Perspective)',
			'Measure Distance',
			'Volume Clip Box',
			'Switch to Light Mode',
			'Enter Fullscreen',
		]);

		for (const button of buttons) {
			const svg = button.querySelector('svg');
			expect(svg, button.title).not.toBeNull();
			expect(button.textContent?.trim()).toBe('');
			expect(svg?.getAttribute('stroke-width')).toBe('1.75');
			expect(svg?.getAttribute('width')).toBe('20');
			expect(svg?.getAttribute('height')).toBe('20');
			expect(button.getAttribute('aria-label')).toBe(button.title);
		}
	});

	it('updates the camera-mode icon and pressed state from the viewer', async () => {
		const button = toolbar.element.querySelector<HTMLButtonElement>('[data-action-id="camera-mode"]');
		expect(button).not.toBeNull();
		expect(button!.getAttribute('aria-pressed')).toBe('false');
		expect(button!.querySelector('svg')?.innerHTML).not.toContain('M5 20V4');

		await toolbar.executeAction('camera-mode');

		expect(button!.getAttribute('aria-pressed')).toBe('true');
		expect(button!.classList.contains('active')).toBe(true);
		expect(button!.title).toBe('Switch to Perspective (Currently Orthographic)');
		expect(button!.querySelector('svg')?.innerHTML).toContain('M5 20V4');
	});
});
