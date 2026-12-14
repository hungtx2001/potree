import { EptBinaryLoader } from './BinaryLoader.js';

export class EptZstandardLoader extends EptBinaryLoader {
	override extension(): string {
		return '.zst';
	}

	override workerName(): string {
		return 'EptZstandardDecoderWorker';
	}
}
