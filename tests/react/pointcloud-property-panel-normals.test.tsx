// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PointCloudPropertyPanel } from '../../src/react/PointCloudPropertyPanel.js';
import { supportsDisplayAttribute } from '../../src/react/FloatingToolbar.js';
import { attributesFromEptSchema } from '../../src/core/loader/attributeMapping.js';
import { parseAttributes } from '../../src/core/loader/POCLoader.js';
import { PointAttribute, PointAttributeTypes, PointAttributes } from '../../src/core/loader/PointAttributes.js';
import type { PointCloudOctree } from '../../src/core/octree/PointCloudOctree.js';
import { PointSizeType, PointShape } from '../../src/core/types.js';

afterEach(cleanup);

const ROOT = join(process.cwd(), 'pointclouds');

function panelPointCloud(table: PointAttributes): PointCloudOctree {
	return {
		material: {
			size: 1,
			minSize: 2,
			pointSizeType: PointSizeType.FIXED,
			shape: PointShape.CIRCLE,
			activeAttributeName: 'rgba',
			opacity: 1,
		},
		getAttributes: () => table,
	} as unknown as PointCloudOctree;
}

function normalsEnabled(table: PointAttributes): { panel: boolean; toolbar: boolean } {
	const pointcloud = panelPointCloud(table);
	render(<PointCloudPropertyPanel pointcloud={pointcloud} viewer={{ useHQ: false }} />);
	const option = screen.getByRole('option', { name: 'Pháp tuyến (Normals)' }) as HTMLOptionElement;
	cleanup();
	return {
		panel: !option.disabled,
		toolbar: supportsDisplayAttribute({ scene: { pointclouds: [pointcloud] } }, 'normal'),
	};
}

describe('PointCloudPropertyPanel normal capability', () => {
	it('enables Normals for both known normal encodings in the lion fixtures', () => {
		const spheremapped = parseAttributes(
			JSON.parse(readFileSync(join(ROOT, 'lion_takanawa', 'cloud.js'), 'utf8'))
		);
		const oct16 = parseAttributes(
			JSON.parse(readFileSync(join(ROOT, 'lion_takanawa_normals', 'cloud.js'), 'utf8'))
		);
		expect(spheremapped.attributes.map((attribute) => attribute.name)).toContain('NORMAL_SPHEREMAPPED');
		expect(oct16.attributes.map((attribute) => attribute.name)).toContain('NORMAL_OCT16');
		expect(normalsEnabled(spheremapped)).toEqual({ panel: true, toolbar: true });
		expect(normalsEnabled(oct16)).toEqual({ panel: true, toolbar: true });
	});

	it('enables Normals for a declared NormalX/Y/Z triplet', () => {
		const parts = new PointAttributes();
		parts.add(new PointAttribute('NormalX', PointAttributeTypes.DATA_TYPE_FLOAT, 3));
		parts.add(new PointAttribute('NormalY', PointAttributeTypes.DATA_TYPE_FLOAT, 3));
		parts.add(new PointAttribute('NormalZ', PointAttributeTypes.DATA_TYPE_FLOAT, 3));
		expect(normalsEnabled(parts)).toEqual({ panel: true, toolbar: true });
	});

	it('disables Normals when the real EPT schema has no normal source', () => {
		const ept = JSON.parse(readFileSync(join(ROOT, 'lion_takanawa_ept_laz_14/ept.json'), 'utf8')) as {
			schema: Array<{ name: string; type: string; size: number }>;
		};
		expect(normalsEnabled(attributesFromEptSchema(ept.schema))).toEqual({ panel: false, toolbar: false });
	});
});
