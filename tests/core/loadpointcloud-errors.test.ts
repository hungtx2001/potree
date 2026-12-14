import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPointCloud } from '../../src/core/index.js';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('loadPointCloud failure propagation', () => {
	it('rejects when an EPT dataset cannot be fetched', async () => {
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('EPT network failure')));
		await expect(loadPointCloud('/missing/ept.json')).rejects.toThrow(/EPT network failure/);
	});

	it('rejects when an EPT metadata response is malformed', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 200 })));
		await expect(loadPointCloud('/broken/ept.json')).rejects.toBeTruthy();
	});

	it('rejects when a COPC request fails', async () => {
		await expect(loadPointCloud('https://example.invalid/file.copc.laz')).rejects.toBeTruthy();
	});
});
