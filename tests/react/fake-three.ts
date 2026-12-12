/**
 * Minimal WebGLRenderer stand-in for jsdom. Real WebGL is unavailable in Node;
 * these tests exercise lifecycle/DOM/projection logic, not GPU rendering.
 */
function fakeVec3() {
	return {
		x: 0,
		y: 0,
		z: 0,
		set() {},
		clone() {
			return fakeVec3();
		},
	};
}

function fakeXrObject() {
	return {
		name: '',
		visible: true,
		children: [] as unknown[],
		position: fakeVec3(),
		rotation: fakeVec3(),
		add(child: unknown) {
			this.children.push(child);
		},
		addEventListener() {},
		removeEventListener() {},
	};
}

export class FakeWebGLRenderer {
	domElement: HTMLCanvasElement;
	outputColorSpace = 'srgb';
	autoClear = true;
	sortObjects = true;
	toneMapping = 0;
	shadowMap = { enabled: false, type: 0 };
	xr = {
		enabled: false,
		isPresenting: false,
		getSession: () => ({ updateRenderState: () => {} }),
		getController: () => fakeXrObject(),
		getControllerGrip: () => fakeXrObject(),
	};
	capabilities = { isWebGL2: true, maxTextureSize: 4096 };

	constructor() {
		this.domElement = document.createElement('canvas');
	}

	getContext() {
		return {
			FLOAT: 0x1406,
			UNSIGNED_BYTE: 0x1401,
			UNSIGNED_SHORT: 0x1403,
			UNSIGNED_INT: 0x1405,
			BYTE: 0x1400,
			SHORT: 0x1402,
			INT: 0x1404,
			createVertexArray: () => ({}),
			bindVertexArray: () => {},
			getExtension: () => null,
			getError: () => 0,
		};
	}

	getPixelRatio() {
		return 1;
	}

	setPixelRatio() {}
	setSize() {}
	setViewport() {}
	setClearColor() {}
	setAnimationLoop() {}
	setScissorTest() {}
	clear() {}
	render() {}
	dispose() {}
	forceContextLoss() {}

	getSize(target: { set: (x: number, y: number) => unknown }) {
		return target?.set?.(1, 1) ?? target;
	}
}
