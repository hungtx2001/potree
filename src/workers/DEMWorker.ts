import { computeDem } from './dem/computeDem.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = (event: MessageEvent) => {
	try {
		const { dem } = computeDem(event.data);
		scope.postMessage({ dem }, [dem.data]);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
