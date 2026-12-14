import { describe, expect, it } from 'vitest';
import { GeoPackageLoader, setGeoPackageModule } from '../../src/core/loader/GeoPackageLoader.js';

describe('GeoPackage module injection', () => {
	it('fails with an actionable error when no module is configured', async () => {
		await expect(
			GeoPackageLoader.loadBuffer(new ArrayBuffer(0), { source: 'missing.gpkg' }),
		).rejects.toThrow(/setGeoPackageModule/);
	});

	it('rejects a module without GeoPackageAPI.open', () => {
		expect(() => setGeoPackageModule({ GeoPackageAPI: {} as any, setSqljsWasmLocateFile: () => {} }))
			.toThrow(/GeoPackageAPI\.open/);
	});

	it('uses the injected module and forwards the sql.js wasm url', async () => {
		const located: string[] = [];
		const geoPackageAPI = {
			open: async () => ({
				getTables: () => ({ features: [] as unknown[] }),
			}),
		};

		setGeoPackageModule(
			{
				GeoPackageAPI: geoPackageAPI,
				setSqljsWasmLocateFile: (locateFile) => {
					located.push(locateFile('sql-wasm.wasm'));
				},
			},
			'data:application/wasm;base64,AA',
		);

		const geo = await GeoPackageLoader.loadBuffer(new ArrayBuffer(0), { source: 'injected.gpkg' });

		expect(geo.path).toBe('injected.gpkg');
		expect(located).toEqual(['data:application/wasm;base64,AA']);
	});
});
