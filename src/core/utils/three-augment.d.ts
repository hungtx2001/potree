import 'three';

/**
 * three >= 0.186 types `EventDispatcher.dispatchEvent` against a per-class event
 * map (`Object3DEventMap`, `MaterialEventMap`, ...), which rejects the custom
 * events Potree objects dispatch. These module augmentations add an open string
 * index signature so those payloads type-check without casts.
 */
declare module 'three' {
	interface Object3DEventMap {
		[key: string]: Record<string, unknown>;
	}

	interface MaterialEventMap {
		[key: string]: Record<string, unknown>;
	}
}
