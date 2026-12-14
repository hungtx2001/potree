// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PointCloudPropertyPanel } from '../../src/react/PointCloudPropertyPanel.js';
import { PointSizeType, PointShape } from '../../src/core/types.js';
import type { PointCloudOctree } from '../../src/core/octree/PointCloudOctree.js';

afterEach(cleanup);

function makePointCloud(shape = PointShape.SQUARE, opacity = 0.5) {
	const material = {
		size: 1,
		minSize: 2,
		pointSizeType: PointSizeType.FIXED,
		shape,
		activeAttributeName: 'rgba',
		opacity,
	};
	const pointcloud = {
		name: 'test-cloud',
		numPoints: 100,
		material,
		getAttribute: (name: string) => (name === 'rgba' ? { name } : undefined),
	};
	return { material, pointcloud: pointcloud as unknown as PointCloudOctree };
}

describe('PointCloudPropertyPanel HQ capabilities', () => {
	it('disables unsupported HQ shapes and opacity and shows the effective values', () => {
		const { material, pointcloud } = makePointCloud();
		render(
			<PointCloudPropertyPanel
				pointcloud={pointcloud}
				viewer={{ useHQ: true, dispatchEvent: () => {} }}
			/>
		);

		const square = screen.getByRole('button', { name: 'Point shape Square' }) as HTMLButtonElement;
		const circle = screen.getByRole('button', { name: 'Point shape Circle' }) as HTMLButtonElement;
		const paraboloid = screen.getByRole('button', { name: 'Point shape Paraboloid' }) as HTMLButtonElement;

		expect(square.disabled).toBe(true);
		expect(paraboloid.disabled).toBe(true);
		expect(square.getAttribute('aria-describedby')).toBe('potree-hq-shape-support');
		expect(circle.disabled).toBe(false);
		// The renderer forces circles, so the panel reports the effective shape.
		expect(circle.getAttribute('aria-pressed')).toBe('true');
		expect(screen.getByText(/HQ chỉ hỗ trợ hạt tròn/)).not.toBeNull();

		const opacity = screen.getByRole('slider', { name: 'Point opacity' }) as HTMLInputElement;
		expect(opacity.disabled).toBe(true);
		expect(opacity.value).toBe('1');
		expect(screen.getByText('100%')).not.toBeNull();
		expect(screen.getByText(/HQ luôn hiển thị độ mờ 100%/)).not.toBeNull();

		// Disabled controls cannot write an unsupported material state.
		fireEvent.click(square);
		expect(material.shape).toBe(PointShape.SQUARE);
	});

	it('uses the live renderer capability API when one is available', () => {
		const { pointcloud } = makePointCloud();
		render(
			<PointCloudPropertyPanel
				pointcloud={pointcloud}
				viewer={{
					useHQ: true,
					dispatchEvent: () => {},
					hqRenderer: {
						supportsPointShape: (shape: number) => shape !== PointShape.PARABOLOID,
						supportsOpacity: (opacity: number) => opacity === 1,
					},
				}}
			/>
		);

		expect((screen.getByRole('button', { name: 'Point shape Square' }) as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByRole('button', { name: 'Point shape Paraboloid' }) as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByRole('slider', { name: 'Point opacity' }) as HTMLInputElement).disabled).toBe(true);
	});

	it('leaves shape and opacity controls enabled outside HQ', () => {
		const { pointcloud } = makePointCloud();
		render(
			<PointCloudPropertyPanel
				pointcloud={pointcloud}
				viewer={{ useHQ: false, dispatchEvent: () => {} }}
			/>
		);

		const square = screen.getByRole('button', { name: 'Point shape Square' }) as HTMLButtonElement;
		const opacity = screen.getByRole('slider', { name: 'Point opacity' }) as HTMLInputElement;
		expect(square.disabled).toBe(false);
		expect(square.getAttribute('aria-pressed')).toBe('true');
		expect(opacity.disabled).toBe(false);
		expect(opacity.value).toBe('0.5');
		expect(screen.queryByText(/HQ chỉ hỗ trợ hạt tròn/)).toBeNull();
	});
});
