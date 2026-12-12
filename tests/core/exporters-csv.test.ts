import { describe, expect, it } from 'vitest';
import { Exporters, escapeCSVField } from '../../src/core/tools/Exporters.js';

/** Independent RFC 4180 CSV reader. */
function parseCSV(text: string, delimiter = ','): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = '';
	let quoted = false;
	let i = 0;

	while (i < text.length) {
		const char = text[i];

		if (quoted) {
			if (char === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i += 2;
					continue;
				}
				quoted = false;
				i++;
				continue;
			}
			field += char;
			i++;
			continue;
		}

		if (char === '"') {
			quoted = true;
			i++;
		} else if (char === delimiter) {
			row.push(field);
			field = '';
			i++;
		} else if (char === '\r' && text[i + 1] === '\n') {
			row.push(field);
			rows.push(row);
			row = [];
			field = '';
			i += 2;
		} else {
			field += char;
			i++;
		}
	}

	if (field.length > 0 || row.length > 0) {
		row.push(field);
		rows.push(row);
	}

	return rows;
}

describe('Exporters.toCSV', () => {
	it('writes a header in X/Y/Z coordinate order with fixed precision', () => {
		const rows = parseCSV(
			Exporters.toCSV([
				{ x: 1.23456, y: 2.34567, z: 3.45678, intensity: 42, classification: 2, mileage: 7.5 },
			])
		);

		expect(rows[0]).toEqual(['Mileage', 'X', 'Y', 'Z', 'Intensity', 'Classification']);
		expect(rows[1]).toEqual(['7.500', '1.235', '2.346', '3.457', '42', '2']);
	});

	it('leaves absent attributes empty instead of fabricating zeroes', () => {
		const rows = parseCSV(Exporters.toCSV([{ x: 1, y: 2, z: 3 }]));
		expect(rows[1]).toEqual(['', '1.000', '2.000', '3.000', '', '']);
	});

	it('appends attribute columns only when at least one point carries them', () => {
		const rows = parseCSV(
			Exporters.toCSV([
				{ x: 0, y: 0, z: 0, returnNumber: 2, numberOfReturns: 3, pointSourceID: 17, color: [10, 20, 30] },
				{ x: 1, y: 1, z: 1 },
			])
		);

		expect(rows[0]).toEqual([
			'Mileage',
			'X',
			'Y',
			'Z',
			'Intensity',
			'Classification',
			'ReturnNumber',
			'NumberOfReturns',
			'PointSourceID',
			'Red',
			'Green',
			'Blue',
		]);
		expect(rows[1].slice(6)).toEqual(['2', '3', '17', '10', '20', '30']);
		expect(rows[2].slice(6)).toEqual(['', '', '', '', '', '']);
	});

	it('escapes fields that contain the delimiter, quotes or newlines', () => {
		expect(escapeCSVField('plain', ',')).toBe('plain');
		expect(escapeCSVField('a,b', ',')).toBe('"a,b"');
		expect(escapeCSVField('a"b', ',')).toBe('"a""b"');
		expect(escapeCSVField('a\nb', ',')).toBe('"a\nb"');
		expect(parseCSV(escapeCSVField('semi;colon', ';'), ';')).toEqual([['semi;colon']]);
		expect(parseCSV(`x\r\ny,"1,2"`)).toEqual([['x'], ['y', '1,2']]);
		expect(parseCSV(Exporters.toCSV([{ x: 1, y: 2, z: 3 }], { delimiter: ';' }), ';')[0]).toEqual([
			'Mileage',
			'X',
			'Y',
			'Z',
			'Intensity',
			'Classification',
		]);
	});

	it('honours an explicit precision', () => {
		const rows = parseCSV(Exporters.toCSV([{ x: 1.23456, y: 0, z: 0 }], { precision: 1 }));
		expect(rows[1][1]).toBe('1.2');
	});

	it('can omit the header', () => {
		const rows = parseCSV(Exporters.toCSV([{ x: 1, y: 2, z: 3 }], { includeHeader: false }));
		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe('');
	});
});
