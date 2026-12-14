// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Annotation } from '../../src/core/tools/Annotation.js';

function annotation() {
	return new Annotation({ position: new THREE.Vector3(0, 0, 0), title: 'Original', description: 'Old text' });
}

describe('annotation inline editing', () => {
	it('turns the title editable on dblclick and commits text on blur', () => {
		const item = annotation();
		const elTitle = item.elTitle as HTMLElement;

		elTitle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		expect(elTitle.getAttribute('contenteditable')).toBe('plaintext-only');

		elTitle.textContent = 'Renamed';
		elTitle.dispatchEvent(new Event('input', { bubbles: true }));
		elTitle.dispatchEvent(new Event('blur'));

		expect(elTitle.hasAttribute('contenteditable')).toBe(false);
		expect(item.title).toBe('Renamed');
	});

	it('falls back to a non-empty title and emits annotation_changed', () => {
		const item = annotation();
		const changed = vi.fn();
		item.addEventListener('annotation_changed', changed);
		const elTitle = item.elTitle as HTMLElement;

		elTitle.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		elTitle.textContent = '   ';
		elTitle.dispatchEvent(new Event('input', { bubbles: true }));
		elTitle.dispatchEvent(new Event('blur'));

		expect(item.title).toBe('Annotation');
		expect(changed).toHaveBeenCalled();
	});

	it('commits the description and stops Escape from reaching the viewer', () => {
		const item = annotation();
		const elDescription = item.elDescription.querySelector('.annotation-description-content') as HTMLElement;
		const viewerKeydown = vi.fn();
		document.addEventListener('keydown', viewerKeydown);

		elDescription.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		elDescription.textContent = 'New text';
		elDescription.dispatchEvent(new Event('input', { bubbles: true }));
		const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
		elDescription.dispatchEvent(escape);

		expect(item.description).toBe('New text');
		expect(escape.defaultPrevented).toBe(true);
		expect(viewerKeydown).not.toHaveBeenCalled();
		document.removeEventListener('keydown', viewerKeydown);
	});

	it('closes an opened description when clicking outside the annotation', () => {
		const item = annotation();
		item.clickTitle();
		expect(item.descriptionVisible).toBe(true);

		document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));

		expect(item.descriptionVisible).toBe(false);
	});
});
