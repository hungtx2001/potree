import { describe, expect, it } from 'vitest';
import {
	decodeLegacyClassificationByte,
	encodeLegacyClassificationFlags,
} from '../../src/core/utils/lasClassification.js';
import { decodeLasPoints } from '../../src/workers/las/decodeLas.js';

function legacyRecord(classificationByte: number): ArrayBuffer {
	const buffer = new ArrayBuffer(26);
	const view = new DataView(buffer);
	view.setInt32(0, 100, true);
	view.setInt32(4, 200, true);
	view.setInt32(8, 300, true);
	view.setUint16(12, 1000, true);
	view.setUint8(14, 0x11); // return 1 of 2
	view.setUint8(15, classificationByte);
	return buffer;
}

describe('legacy LAS classification and flags', () => {
	it('splits class 2 with the withheld flag (0x82) instead of emitting class 130', () => {
		const { classification, flags } = decodeLegacyClassificationByte(0x82);
		expect(classification).toBe(2);
		expect(flags).toEqual({ synthetic: false, keyPoint: false, withheld: true });
		expect(classification).toBeLessThanOrEqual(31);
	});

	it('round-trips the three legacy flag bits', () => {
		expect(encodeLegacyClassificationFlags({ synthetic: true })).toBe(0x20);
		expect(encodeLegacyClassificationFlags({ keyPoint: true })).toBe(0x40);
		expect(encodeLegacyClassificationFlags({ withheld: true })).toBe(0x80);
		expect(encodeLegacyClassificationFlags({ synthetic: true, keyPoint: true, withheld: true })).toBe(0xe0);
	});

	it('decodes worker output class and flags separately for a 0x82 record', () => {
		const { message, transferables } = decodeLasPoints({
			buffer: legacyRecord(0x82),
			numPoints: 1,
			pointSize: 26,
			pointFormatID: 0,
			scale: [0.001, 0.001, 0.001],
			offset: [0, 0, 0],
			mins: [0, 0, 0],
		});

		expect(new Uint8Array(message.classification)[0]).toBe(2);
		expect(new Uint8Array(message.classificationFlags)[0]).toBe(0b100);
		expect(transferables).toContain(message.classificationFlags);
	});
});
