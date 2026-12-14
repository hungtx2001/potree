import { runtime } from './runtime.js';

/**
 * Resolve a path inside the shipped `resources/` directory.
 *
 * `runtime.resourcePath` may be an absolute URL (default), a root-relative
 * deployment path (`/sub/app/resources`) or a document-relative path
 * (`./potree/resources`). The last form must be resolved against
 * `document.baseURI`, otherwise `new URL(...)` throws and every icon/texture
 * fetch fails. In Node (SSR) the joined path is returned unchanged.
 */
export function resolveResourceUrl(path: string): string {
	const base = runtime.resourcePath || './resources';
	const joined = `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
	if (typeof document === 'undefined') return joined;
	try {
		return new URL(joined, document.baseURI).href;
	} catch {
		return joined;
	}
}
