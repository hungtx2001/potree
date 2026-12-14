/**
 * LAS 1.0-1.2 point formats 0-3 pack the classification into bits 0-4 of byte 15 and the
 * synthetic/key-point/withheld flags into bits 5-7. LAS 1.4 formats 6-10 use a full byte.
 */

export const LAS_CLASSIFICATION_MASK = 0b11111;

export interface LasClassificationFlags {
	synthetic: boolean;
	keyPoint: boolean;
	withheld: boolean;
}

/** Split a legacy classification byte into its ASPRS class and the three flag bits. */
export function decodeLegacyClassificationByte(byte: number): {
	classification: number;
	flags: LasClassificationFlags;
} {
	return {
		classification: byte & LAS_CLASSIFICATION_MASK,
		flags: {
			synthetic: (byte & 0b100000) !== 0,
			keyPoint: (byte & 0b1000000) !== 0,
			withheld: (byte & 0b10000000) !== 0,
		},
	};
}

/** Pack the three legacy flag bits back into bits 5-7 of a classification byte. */
export function encodeLegacyClassificationFlags(flags: Partial<LasClassificationFlags>): number {
	return (flags.synthetic ? 0b100000 : 0) |
		(flags.keyPoint ? 0b1000000 : 0) |
		(flags.withheld ? 0b10000000 : 0);
}
