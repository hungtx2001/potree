import { describe, expect, it } from 'vitest';
import { PointCloudOctreeNode } from '../../src/core/octree/PointCloudOctree.js';

function nodeWithChildren(count: number): PointCloudOctreeNode {
	const node = new PointCloudOctreeNode();
	for (let i = 0; i < count; i++) {
		node.children[i] = { index: i };
	}
	return node;
}

describe('PointCloudOctreeNode.getChildren', () => {
	it('returns a fresh array by default', () => {
		const node = nodeWithChildren(3);
		const first = node.getChildren();
		const second = node.getChildren();
		expect(first).toHaveLength(3);
		expect(first).not.toBe(second);
	});

	it('reuses a caller-owned target without aliasing its contents', () => {
		const node = nodeWithChildren(3);
		const target: unknown[] = [{ stale: true }, { stale: true }];
		const result = node.getChildren(target);

		expect(result).toBe(target);
		expect(target).toHaveLength(3);
		expect(target).not.toContainEqual({ stale: true });

		// The caller's array keeps the exact node references it was filled with.
		node.children[0] = { index: 'changed' };
		expect(target[0]).toEqual({ index: 0 });
		expect(result).toBe(target);
	});

	it('clears the target when there are no children', () => {
		const node = nodeWithChildren(0);
		const target = [{ stale: true }];
		expect(node.getChildren(target)).toBe(target);
		expect(target).toEqual([]);
	});
});
