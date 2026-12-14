/**
 * Potree 2.0 decoder worker. Decoding lives in ./potree/decodePotreePoints.ts
 * so tests and the embedded Blob fallback run the same code.
 */
import { decodePotreePoints } from './potree/decodePotreePoints.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = (event: MessageEvent) => {
	try {
		const { message, transferables } = decodePotreePoints(event.data);
		scope.postMessage(message, transferables);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
