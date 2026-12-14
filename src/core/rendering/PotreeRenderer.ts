
import * as THREE from 'three';
import { PointCloudTree } from '../octree/PointCloudTree.js';
import { MAX_CLIPPOLYGON_VERTICES } from '../materials/PointCloudMaterial.js';
import { PointSizeType, ClipTask, ElevationGradientRepeat } from '../types.js';
import { runtime } from '../runtime/runtime.js';
import { filterDefines, normalizationUniforms, normalizeFilterRange } from './attributeCapabilities.js';

// Copied from three.js: WebGLRenderer.js
function paramThreeToGL(_gl: any, p: any): number {
	const ext = (name: string) => _gl.getExtension ? _gl.getExtension(name) : null;

	if (p === THREE.RepeatWrapping) return _gl.REPEAT;
	if (p === THREE.ClampToEdgeWrapping) return _gl.CLAMP_TO_EDGE;
	if (p === THREE.MirroredRepeatWrapping) return _gl.MIRRORED_REPEAT;

	if (p === THREE.NearestFilter) return _gl.NEAREST;
	if (p === THREE.NearestMipMapNearestFilter) return _gl.NEAREST_MIPMAP_NEAREST;
	if (p === THREE.NearestMipMapLinearFilter) return _gl.NEAREST_MIPMAP_LINEAR;

	if (p === THREE.LinearFilter) return _gl.LINEAR;
	if (p === THREE.LinearMipMapNearestFilter) return _gl.LINEAR_MIPMAP_NEAREST;
	if (p === THREE.LinearMipMapLinearFilter) return _gl.LINEAR_MIPMAP_LINEAR;

	if (p === THREE.UnsignedByteType) return _gl.UNSIGNED_BYTE;
	if (p === (THREE as any).UnsignedShort4444Type) return _gl.UNSIGNED_SHORT_4_4_4_4;
	if (p === (THREE as any).UnsignedShort5551Type) return _gl.UNSIGNED_SHORT_5_5_5_1;

	if (p === THREE.ByteType) return _gl.BYTE;
	if (p === THREE.ShortType) return _gl.SHORT;
	if (p === THREE.UnsignedShortType) return _gl.UNSIGNED_SHORT;
	if (p === THREE.IntType) return _gl.INT;
	if (p === THREE.UnsignedIntType) return _gl.UNSIGNED_INT;
	if (p === THREE.FloatType) return _gl.FLOAT;

	if (p === THREE.HalfFloatType) {
		const extension = ext('OES_texture_half_float');
		if (extension) return extension.HALF_FLOAT_OES;
	}

	if (p === (THREE as any).AlphaFormat) return _gl.ALPHA;
	if (p === (THREE as any).RGBFormat) return _gl.RGB;
	if (p === THREE.RGBAFormat) return _gl.RGBA;
	if (p === THREE.DepthFormat) return _gl.DEPTH_COMPONENT;
	if (p === THREE.DepthStencilFormat) return _gl.DEPTH_STENCIL;

	if (p === THREE.AddEquation) return _gl.FUNC_ADD;
	if (p === THREE.SubtractEquation) return _gl.FUNC_SUBTRACT;
	if (p === THREE.ReverseSubtractEquation) return _gl.FUNC_REVERSE_SUBTRACT;

	if (p === THREE.ZeroFactor) return _gl.ZERO;
	if (p === THREE.OneFactor) return _gl.ONE;
	if (p === THREE.SrcColorFactor) return _gl.SRC_COLOR;
	if (p === THREE.OneMinusSrcColorFactor) return _gl.ONE_MINUS_SRC_COLOR;
	if (p === THREE.SrcAlphaFactor) return _gl.SRC_ALPHA;
	if (p === THREE.OneMinusSrcAlphaFactor) return _gl.ONE_MINUS_SRC_ALPHA;
	if (p === THREE.DstAlphaFactor) return _gl.DST_ALPHA;
	if (p === THREE.OneMinusDstAlphaFactor) return _gl.ONE_MINUS_DST_ALPHA;

	if (p === THREE.DstColorFactor) return _gl.DST_COLOR;
	if (p === THREE.OneMinusDstColorFactor) return _gl.ONE_MINUS_DST_COLOR;
	if (p === THREE.SrcAlphaSaturateFactor) return _gl.SRC_ALPHA_SATURATE;

	const s3tc = ext('WEBGL_compressed_texture_s3tc');
	if (s3tc) {
		if (p === (THREE as any).RGB_S3TC_DXT1_Format) return s3tc.COMPRESSED_RGB_S3TC_DXT1_EXT;
		if (p === (THREE as any).RGBA_S3TC_DXT1_Format) return s3tc.COMPRESSED_RGBA_S3TC_DXT1_EXT;
		if (p === (THREE as any).RGBA_S3TC_DXT3_Format) return s3tc.COMPRESSED_RGBA_S3TC_DXT3_EXT;
		if (p === (THREE as any).RGBA_S3TC_DXT5_Format) return s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT;
	}

	return 0;
}

let attributeLocations = {
	"position": {name: "position", location: 0},
	"color": {name: "color", location: 1},
	"rgba": {name: "color", location: 1},
	"intensity": {name: "intensity", location: 2},
	"classification": {name: "classification", location: 3},
	"returnNumber": {name: "returnNumber", location: 4},
	"return number": {name: "returnNumber", location: 4},
	"returns": {name: "returnNumber", location: 4},
	"numberOfReturns": {name: "numberOfReturns", location: 5},
	"number of returns": {name: "numberOfReturns", location: 5},
	"pointSourceID": {name: "pointSourceID", location: 6},
	"source id": {name: "pointSourceID", location: 6},
	"point source id": {name: "pointSourceID", location: 6},
	"indices": {name: "indices", location: 7},
	"normal": {name: "normal", location: 8},
	"spacing": {name: "spacing", location: 9},
	"gps-time":  {name: "gpsTime", location: 10},
	"aExtra":  {name: "aExtra", location: 11},
};

class Shader {
	public gl: any;
	public name: string;
	public vsSource: string;
	public fsSource: string;
	public cache: Map<string, any>;
	public vs: any;
	public fs: any;
	public program: any;
	public uniformLocations: Record<string, any>;
	public attributeLocations: Record<string, any>;
	public uniformBlockIndices: Record<string, any>;
	public uniformBlocks: Record<string, any>;
	public uniforms: Record<string, any>;
	/** Last rendered define block; rebuilding identical sources is pure allocation. */
	public definesString: string | null = null;

	constructor(gl: any, name: string, vsSource: string, fsSource: string) {
		this.gl = gl;
		this.name = name;
		this.vsSource = vsSource;
		this.fsSource = fsSource;

		this.cache = new Map();

		this.vs = null;
		this.fs = null;
		this.program = null;

		this.uniformLocations = {};
		this.attributeLocations = {};
		this.uniformBlockIndices = {};
		this.uniformBlocks = {};
		this.uniforms = {};

		this.update(vsSource, fsSource);
	}

	update(vsSource, fsSource) {
		this.vsSource = vsSource;
		this.fsSource = fsSource;

		this.linkProgram();
	}

	compileShader(shader, source){
		let gl = this.gl;

		gl.shaderSource(shader, source);

		gl.compileShader(shader);

		let success = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
		if (!success) {
			let info = gl.getShaderInfoLog(shader);
			let numberedSource = source.split("\n").map((a, i) => `${i + 1}`.padEnd(5) + a).join("\n");
			throw `could not compile shader ${this.name}: ${info}, \n${numberedSource}`;
		}
	}

	linkProgram() {

		const tStart = performance.now();

		let gl = this.gl;

		this.uniformLocations = {};
		this.attributeLocations = {};
		this.uniforms = {};

		let cached = this.cache.get(`${this.vsSource}, ${this.fsSource}`);
		if (cached) {
			this.program = cached.program;
			this.vs = cached.vs;
			this.fs = cached.fs;
			this.attributeLocations = cached.attributeLocations;
			this.uniformLocations = cached.uniformLocations;
			this.uniformBlocks = cached.uniformBlocks;
			this.uniforms = cached.uniforms;

			return;
		} else {
			gl.useProgram(null);

			this.vs = gl.createShader(gl.VERTEX_SHADER);
			this.fs = gl.createShader(gl.FRAGMENT_SHADER);
			this.program = gl.createProgram();

			for(let name of Object.keys(attributeLocations)){
				let location = attributeLocations[name].location;
				let glslName = attributeLocations[name].name;
				gl.bindAttribLocation(this.program, location, glslName);
			}

			this.compileShader(this.vs, this.vsSource);
			this.compileShader(this.fs, this.fsSource);

			let program = this.program;

			gl.attachShader(program, this.vs);
			gl.attachShader(program, this.fs);

			gl.linkProgram(program);

			gl.detachShader(program, this.vs);
			gl.detachShader(program, this.fs);

			let success = gl.getProgramParameter(program, gl.LINK_STATUS);
			if (!success) {
				let info = gl.getProgramInfoLog(program);
				throw `could not link program ${this.name}: ${info}`;
			}

			{ // attribute locations
				let numAttributes = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES);

				for (let i = 0; i < numAttributes; i++) {
					let attribute = gl.getActiveAttrib(program, i);

					let location = gl.getAttribLocation(program, attribute.name);

					this.attributeLocations[attribute.name] = location;
				}
			}

			{ // uniform locations
				let numUniforms = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);

				for (let i = 0; i < numUniforms; i++) {
					let uniform = gl.getActiveUniform(program, i);

					let location = gl.getUniformLocation(program, uniform.name);

					this.uniformLocations[uniform.name] = location;
					this.uniforms[uniform.name] = {
						location: location,
						value: null,
					};
				}
			}

			// uniform blocks
			if(gl instanceof WebGL2RenderingContext){ 
				let numBlocks = gl.getProgramParameter(program, gl.ACTIVE_UNIFORM_BLOCKS);

				for (let i = 0; i < numBlocks; i++) {
					let blockName = gl.getActiveUniformBlockName(program, i);
					if (!blockName) continue;

					let blockIndex = gl.getUniformBlockIndex(program, blockName);

					this.uniformBlockIndices[blockName] = blockIndex;

					gl.uniformBlockBinding(program, blockIndex, blockIndex);
					let dataSize = gl.getActiveUniformBlockParameter(program, blockIndex, gl.UNIFORM_BLOCK_DATA_SIZE);

					let uBuffer = gl.createBuffer();	
					gl.bindBuffer(gl.UNIFORM_BUFFER, uBuffer);
					gl.bufferData(gl.UNIFORM_BUFFER, dataSize, gl.DYNAMIC_READ);

					gl.bindBufferBase(gl.UNIFORM_BUFFER, blockIndex, uBuffer);

					gl.bindBuffer(gl.UNIFORM_BUFFER, null);

					this.uniformBlocks[blockName] = {
						name: blockName,
						index: blockIndex,
						dataSize: dataSize,
						buffer: uBuffer
					};

				}
			}

			let cached = {
				program: this.program,
				vs: this.vs,
				fs: this.fs,
				attributeLocations: this.attributeLocations,
				uniformLocations: this.uniformLocations,
				uniforms: this.uniforms,
				uniformBlocks: this.uniformBlocks,
			};

			this.cache.set(`${this.vsSource}, ${this.fsSource}`, cached);
		}

		const tEnd = performance.now();
		const duration = tEnd - tStart;

		console.log(`shader compile duration: ${duration.toFixed(3)}`);


	}

	setUniformMatrix4(name, value) {
		const gl = this.gl;
		const location = this.uniformLocations[name];

		if (location == null) {
			return;
		}

		let tmp = new Float32Array(value.elements);
		gl.uniformMatrix4fv(location, false, tmp);
	}

	setUniform1f(name, value) {
		const gl = this.gl;
		const uniform = this.uniforms[name];

		if (uniform === undefined) {
			return;
		}

		if(uniform.value === value){
			return;
		}

		uniform.value = value;

		gl.uniform1f(uniform.location, value);
	}

	setUniformBoolean(name, value) {
		const gl = this.gl;
		const uniform = this.uniforms[name];

		if (uniform === undefined) {
			return;
		}

		if(uniform.value === value){
			return;
		}

		uniform.value = value;

		gl.uniform1i(uniform.location, value);
	}

	setUniformTexture(name, value) {
		const gl = this.gl;
		const location = this.uniformLocations[name];

		if (location == null) {
			return;
		}

		gl.uniform1i(location, value);
	}

	setUniform2f(name, value) {
		const gl = this.gl;
		const location = this.uniformLocations[name];

		if (location == null) {
			return;
		}

		gl.uniform2f(location, value[0], value[1]);
	}

	setUniform3f(name, value) {
		const gl = this.gl;
		const location = this.uniformLocations[name];

		if (location == null) {
			return;
		}

		gl.uniform3f(location, value[0], value[1], value[2]);
	}

	setUniform(name, value) {

		if (value.constructor === THREE.Matrix4) {
			this.setUniformMatrix4(name, value);
		} else if (typeof value === "number") {
			this.setUniform1f(name, value);
		} else if (typeof value === "boolean") {
			this.setUniformBoolean(name, value);
		} else if (value instanceof WebGLTexture) {
			this.setUniformTexture(name, value);
		} else if (value instanceof Array) {

			if (value.length === 2) {
				this.setUniform2f(name, value);
			} else if (value.length === 3) {
				this.setUniform3f(name, value);
			}

		} else {
			console.error("unhandled uniform type: ", name, value);
		}

	}


	setUniform1i(name, value) {
		let gl = this.gl;
		let location = this.uniformLocations[name];

		if (location == null) {
			return;
		}

		gl.uniform1i(location, value);
	}

};

class WebGLTexture {
	public gl: any;
	public texture: any;
	public id: any;
	public target: any;
	public version: number;

	constructor(gl: any, texture: any) {
		this.gl = gl;

		this.texture = texture;
		this.id = gl.createTexture();

		this.target = gl.TEXTURE_2D;
		this.version = -1;

		this.update();
	}

	update() {

		if (!this.texture.image) {
			this.version = this.texture.version;

			return;
		}

		let gl = this.gl;
		let texture = this.texture;

		if (this.version === texture.version) {
			return;
		}

		this.target = gl.TEXTURE_2D;

		gl.bindTexture(this.target, this.id);

		let level = 0;
		let internalFormat = paramThreeToGL(gl, texture.format);
		let width = texture.image.width;
		let height = texture.image.height;
		let border = 0;
		let srcFormat = internalFormat;
		let srcType = paramThreeToGL(gl, texture.type);
		let data;

		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, texture.flipY);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, texture.premultiplyAlpha);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, texture.unpackAlignment);

		if (texture instanceof THREE.DataTexture) {
			data = texture.image.data;

			gl.texParameteri(this.target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(this.target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

			gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, paramThreeToGL(gl, texture.magFilter));
			gl.texParameteri(this.target, gl.TEXTURE_MIN_FILTER, paramThreeToGL(gl, texture.minFilter));

			gl.texImage2D(this.target, level, internalFormat,
				width, height, border, srcFormat, srcType,
				data);
		} else if ((texture instanceof THREE.CanvasTexture) || (texture instanceof THREE.Texture)) {
			data = texture.image;

			gl.texParameteri(this.target, gl.TEXTURE_WRAP_S, paramThreeToGL(gl, texture.wrapS));
			gl.texParameteri(this.target, gl.TEXTURE_WRAP_T, paramThreeToGL(gl, texture.wrapT));

			gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, paramThreeToGL(gl, texture.magFilter));
			gl.texParameteri(this.target, gl.TEXTURE_MIN_FILTER, paramThreeToGL(gl, texture.minFilter));

			gl.texImage2D(this.target, level, internalFormat,
				internalFormat, srcType, data);

			if (texture instanceof THREE.Texture) {gl.generateMipmap(gl.TEXTURE_2D);}
		}

		gl.bindTexture(this.target, null);

		this.version = texture.version;
	}

};

class WebGLBuffer {
	public numElements: number;
	public vao: any;
	public vbos: Map<any, any>;
	/** Program whose attribute pointers are currently installed in this VAO. */
	public attributeProgram: any = null;

	constructor() {
		this.numElements = 0;
		this.vao = null;
		this.vbos = new Map();
	}

};

export class Renderer {
	public threeRenderer: any;
	public gl: any;
	public buffers: Map<any, any>;
	public shaders: Map<any, any>;
	public textures: Map<any, any>;
	/** Materials already wired to the renderer's cache eviction; no per-frame work. */
	private _watchedMaterials = new WeakSet<object>();
	/** GL texture ownership: a texture may be borrowed by several materials (HQSplat clones). */
	private _textureOwners = new Map<any, Set<any>>();
	private _materialTextures = new Map<any, Set<any>>();
	public glTypeMapping: Map<any, any>;
	public toggle: number = 0;
	/** Per-node fade-in start; WeakMap keeps node classes untouched and entries collectible. */
	private _nodeFadeStarts: WeakMap<object, number> = new WeakMap();
	/** Reused uniform value for (node world translation - crop origin) in double precision. */
	private _cropNodeOffset: [number, number] = [0, 0];
	private _nodeWorldView = new THREE.Matrix4();
	private _nodeMatrixHolder = new Float32Array(16);
	private _identityWorld = new THREE.Matrix4();
	private _cachedProjection = new THREE.Matrix4();
	private _cachedProjectionInverse = new THREE.Matrix4();
	private _cachedProjectionValid = false;

	constructor(threeRenderer: any) {
		this.threeRenderer = threeRenderer;
		this.gl = this.threeRenderer.getContext();

		this.buffers = new Map();
		this.shaders = new Map();
		this.textures = new Map();

		this.glTypeMapping = new Map();
		this.glTypeMapping.set(Float32Array, this.gl.FLOAT);
		this.glTypeMapping.set(Uint8Array, this.gl.UNSIGNED_BYTE);
		this.glTypeMapping.set(Uint16Array, this.gl.UNSIGNED_SHORT);
		this.glTypeMapping.set(Uint32Array, (this.gl as any).UNSIGNED_INT || 0x1405);
		this.glTypeMapping.set(Int8Array, (this.gl as any).BYTE || 0x1400);
		this.glTypeMapping.set(Int16Array, (this.gl as any).SHORT || 0x1402);
		this.glTypeMapping.set(Int32Array, (this.gl as any).INT || 0x1404);

		this.toggle = 0;
	}

	deleteBuffer(geometry) {

		let gl = this.gl;
		const webglBuffer = this.buffers.get(geometry);
		if (webglBuffer != null) {
			for (const vbo of webglBuffer.vbos.values()) {
				if (vbo?.handle) gl.deleteBuffer(vbo.handle);
			}
			webglBuffer.vbos.clear();
			if (webglBuffer.vao) gl.deleteVertexArray(webglBuffer.vao);
			webglBuffer.vao = null;
			this.buffers.delete(geometry);
		}
	}

	/** Cache the material's shader/textures and release them from both GL and the maps on dispose. */
	public watchMaterial(material: any): void {
		if (!material || this._watchedMaterials.has(material)) return;
		this._watchedMaterials.add(material);
		material.addEventListener?.('dispose', () => this.releaseMaterial(material));
	}

	private materialTextureSlots(material: any): Set<any> {
		const slots = new Set<any>();
		for (const texture of [
			material?.visibleNodesTexture,
			material?.gradientTexture,
			material?.classificationTexture,
			material?.matcapTexture,
		]) {
			if (texture) slots.add(texture);
		}
		return slots;
	}

	/** Record which material owns which texture slot; delete only after the last owner lets go. */
	public trackMaterialTextures(material: any): void {
		const previous = this._materialTextures.get(material) ?? new Set<any>();
		const current = this.materialTextureSlots(material);

		for (const texture of previous) {
			if (current.has(texture)) continue;
			this.releaseTextureOwner(material, texture);
		}
		for (const texture of current) {
			if (previous.has(texture)) continue;
			let owners = this._textureOwners.get(texture);
			if (!owners) {
				owners = new Set<any>();
				this._textureOwners.set(texture, owners);
			}
			owners.add(material);
		}
		this._materialTextures.set(material, current);
	}

	private releaseTextureOwner(material: any, texture: any): void {
		const owners = this._textureOwners.get(texture);
		if (owners) {
			owners.delete(material);
			if (owners.size > 0) return;
			this._textureOwners.delete(texture);
		}

		const webglTexture = this.textures.get(texture);
		if (!webglTexture) return;
		try {
			if (webglTexture.id) this.gl.deleteTexture(webglTexture.id);
		} catch {
			// Context already lost.
		}
		this.textures.delete(texture);
	}

	public releaseMaterial(material: any): void {
		const gl = this.gl;
		const shader = this.shaders.get(material);
		if (shader) {
			const programs = new Set<any>();
			const shaders = new Set<any>();
			const buffers = new Set<any>();

			// A Shader keeps every compiled define variant in its cache, and each
			// variant owns a program, two shader objects and its uniform-block buffers.
			const variants = [...(shader.cache?.values?.() ?? []), shader];
			for (const variant of variants) {
				if (!variant) continue;
				if (variant.program) programs.add(variant.program);
				if (variant.vs) shaders.add(variant.vs);
				if (variant.fs) shaders.add(variant.fs);
				for (const blockName of Object.keys(variant.uniformBlocks ?? {})) {
					const buffer = variant.uniformBlocks[blockName]?.buffer;
					if (buffer) buffers.add(buffer);
				}
			}

			try {
				for (const buffer of buffers) gl.deleteBuffer(buffer);
				for (const shaderObject of shaders) gl.deleteShader(shaderObject);
				for (const program of programs) gl.deleteProgram(program);
			} catch {
				// Context already lost.
			}
			shader.cache?.clear?.();
			if (shader.uniformBlocks) shader.uniformBlocks = {};
			this.shaders.delete(material);
		}

		for (const texture of this._materialTextures.get(material) ?? []) {
			this.releaseTextureOwner(material, texture);
		}
		this._materialTextures.delete(material);
	}

	createBuffer(geometry){
		let gl = this.gl;
		let webglBuffer = new WebGLBuffer();
		webglBuffer.vao = gl.createVertexArray();
		webglBuffer.numElements = geometry.attributes.position.count;

		gl.bindVertexArray(webglBuffer.vao);

		for(let attributeName in geometry.attributes){
			let bufferAttribute = geometry.attributes[attributeName];

			let vbo = gl.createBuffer();
			gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
			gl.bufferData(gl.ARRAY_BUFFER, bufferAttribute.array, gl.STATIC_DRAW);

			let normalized = bufferAttribute.normalized;
			let type = this.glTypeMapping.get(bufferAttribute.array.constructor);

			if(attributeLocations[attributeName] === undefined){
				//attributeLocation = attributeLocations["aExtra"];
			}else{
				let attributeLocation = attributeLocations[attributeName].location;

				gl.vertexAttribPointer(attributeLocation, bufferAttribute.itemSize, type, normalized, 0, 0);
				gl.enableVertexAttribArray(attributeLocation);
			}


			webglBuffer.vbos.set(attributeName, {
				handle: vbo,
				name: attributeName,
				count: bufferAttribute.count,
				itemSize: bufferAttribute.itemSize,
				type: geometry.attributes.position.array.constructor,
				version: 0
			});
		}

		gl.bindBuffer(gl.ARRAY_BUFFER, null);
		gl.bindVertexArray(null);
		webglBuffer.attributeProgram = null;

		let disposeHandler = (_event) => {
			this.deleteBuffer(geometry);
			geometry.removeEventListener("dispose", disposeHandler);
		};
		geometry.addEventListener("dispose", disposeHandler);

		return webglBuffer;
	}

	updateBuffer(geometry){
		let gl = this.gl;

		let webglBuffer = this.buffers.get(geometry);

		gl.bindVertexArray(webglBuffer.vao);

		for(let attributeName in geometry.attributes){
			let bufferAttribute = geometry.attributes[attributeName];

			let normalized = bufferAttribute.normalized;
			let type = this.glTypeMapping.get(bufferAttribute.array.constructor);

			let vbo = null;
			if(!webglBuffer.vbos.has(attributeName)){
				vbo = gl.createBuffer();

				webglBuffer.vbos.set(attributeName, {
					handle: vbo,
					name: attributeName,
					count: bufferAttribute.count,
					itemSize: bufferAttribute.itemSize,
					type: geometry.attributes.position.array.constructor,
					version: bufferAttribute.version
				});
			}else{
				vbo = webglBuffer.vbos.get(attributeName).handle;
				webglBuffer.vbos.get(attributeName).version = bufferAttribute.version;
			}

			gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
			gl.bufferData(gl.ARRAY_BUFFER, bufferAttribute.array, gl.STATIC_DRAW);

			if(attributeLocations[attributeName] === undefined){
				//attributeLocation = attributeLocations["aExtra"];
			}else{
				let attributeLocation = attributeLocations[attributeName].location;
				
				gl.vertexAttribPointer(attributeLocation, bufferAttribute.itemSize, type, normalized, 0, 0);
				gl.enableVertexAttribArray(attributeLocation);
			}
		}

		gl.bindBuffer(gl.ARRAY_BUFFER, null);
		gl.bindVertexArray(null);
		webglBuffer.attributeProgram = null;
	}

	traverse(scene: any) {

		let octrees: any[] = [];

		let stack = [scene];
		while (stack.length > 0) {

			let node = stack.pop();

			if (node instanceof PointCloudTree || (node as any)?.isPointCloudTree || ((node as any)?.pcoGeometry && (node as any)?.visibleNodes)) {
				octrees.push(node);
				continue;
			}

			if (node && node.children) {
				let visibleChildren = node.children.filter((c: any) => c.visible);
				stack.push(...visibleChildren);
			}

		}

		let result = {
			octrees: octrees
		};

		return result;
	}



	renderNodes(octree: any, nodes: any, visibilityTextureData: any, camera: any, target: any, shader: any, params: any = {}) {

		if ((runtime as any).measureTimings) performance.mark("renderNodes-start");

		let gl = this.gl;

		let material = params.material ? params.material : octree.material;
		let shadowMaps = params.shadowMaps == null ? [] : params.shadowMaps;
		let view = camera.matrixWorldInverse;

		if(params.viewOverride){
			view = params.viewOverride;
		}

		// The scene traversal is the authoritative transform update. Re-forcing it
		// per node was O(nodes * descendants) for nothing.
		if (octree?.updateMatrixWorld) octree.updateMatrixWorld();

		let worldView = this._nodeWorldView;
		const mat4holder = this._nodeMatrixHolder;
		const clipPolygonVertexStride = MAX_CLIPPOLYGON_VERTICES * 3;
		const fadeDuration = 200;

		// Material-wide filters: identical for every node in this octree.
		shader.setUniform2f("uFilterReturnNumberRange", material.uniforms.uFilterReturnNumberRange.value);
		shader.setUniform2f("uFilterNumberOfReturnsRange", material.uniforms.uFilterNumberOfReturnsRange.value);
		shader.setUniform2f("uFilterPointSourceIDClipRange", material.uniforms.uFilterPointSourceIDClipRange.value);

		// Clip-polygon data is node-independent except for proj*view*world.
		const clipPolygons = material.clipPolygons ?? [];
		const clipPolygonCount = clipPolygons.length;
		const clipPolygonVCount: number[] = [];
		let clipPolygonVertices: Float32Array | null = null;
		const clipPolygonBaseMatrices: THREE.Matrix4[] = [];
		let clipPolygonMatrices: Float32Array | null = null;
		const clipNodeMatrix = new THREE.Matrix4();
		if (clipPolygonCount > 0) {
			clipPolygonVertices = new Float32Array(clipPolygonVertexStride * clipPolygonCount);
			clipPolygonMatrices = new Float32Array(16 * clipPolygonCount);
			for (let p = 0; p < clipPolygonCount; p++) {
				const clipPolygon = clipPolygons[p];
				clipPolygonVCount.push(clipPolygon.markers.length);
				clipPolygonBaseMatrices.push(
					new THREE.Matrix4().multiplyMatrices(clipPolygon.projMatrix, clipPolygon.viewMatrix)
				);
				for (let j = 0; j < clipPolygon.markers.length; j++) {
					clipPolygonVertices[p * clipPolygonVertexStride + (j * 3 + 0)] = clipPolygon.markers[j].position.x;
					clipPolygonVertices[p * clipPolygonVertexStride + (j * 3 + 1)] = clipPolygon.markers[j].position.y;
					clipPolygonVertices[p * clipPolygonVertexStride + (j * 3 + 2)] = clipPolygon.markers[j].position.z;
				}
			}
		}

		let i = 0;
		for (let node of nodes) {

			const allowedNodes = runtime.debug.allowedNodes;
			if (Array.isArray(allowedNodes)) {
				if (!allowedNodes.includes(node.name)) {
					continue;
				}
			}

			let world = node.sceneNode ? node.sceneNode.matrixWorld : this._identityWorld;
			worldView.multiplyMatrices(view, world);

			if (visibilityTextureData) {
				let vnStart = visibilityTextureData.offsets.get(node);
				shader.setUniform1f("uVNStart", vnStart);
			}


			let level = node.getLevel();

			if(node.debug){
				shader.setUniform("uDebug", true);
			}else{
				shader.setUniform("uDebug", false);
			}

			// let isLeaf = false;
			// if(node instanceof PointCloudOctreeNode){
			// 	isLeaf = Object.keys(node.children).length === 0;
			// }else if(node instanceof PointCloudArena4DNode){
			// 	isLeaf = node.geometryNode.isLeaf;
			// }
			// shader.setUniform("uIsLeafNode", isLeaf);

			// let isLeaf = node.children.filter(n => n != null).length === 0;
			// if(!isLeaf){
			// 	continue;
			// }


			// TODO consider passing matrices in an array to avoid uniformMatrix4fv overhead
			const lModel = shader.uniformLocations["modelMatrix"];
			if (lModel) {
				mat4holder.set(world.elements);
				gl.uniformMatrix4fv(lModel, false, mat4holder);
			}

			const lModelView = shader.uniformLocations["modelViewMatrix"];
			//mat4holder.set(worldView.elements);
			// faster then set in chrome 63
			for(let j = 0; j < 16; j++){
				mat4holder[j] = worldView.elements[j];
			}
			gl.uniformMatrix4fv(lModelView, false, mat4holder);

			{ // Clip Polygons
				if (clipPolygonCount > 0 && clipPolygonVertices && clipPolygonMatrices) {
					for (let p = 0; p < clipPolygonCount; p++) {
						clipNodeMatrix.multiplyMatrices(clipPolygonBaseMatrices[p], world);
						const offset = p * 16;
						for (let j = 0; j < 16; j++) clipPolygonMatrices[offset + j] = clipNodeMatrix.elements[j];
					}

					const lClipPolygonVCount = shader.uniformLocations["uClipPolygonVCount[0]"];
					gl.uniform1iv(lClipPolygonVCount, clipPolygonVCount);

					const lClipPolygonVP = shader.uniformLocations["uClipPolygonWVP[0]"];
					gl.uniformMatrix4fv(lClipPolygonVP, false, clipPolygonMatrices);

					const lClipPolygons = shader.uniformLocations["uClipPolygonVertices[0]"];
					gl.uniform3fv(lClipPolygons, clipPolygonVertices);
				}
			}

			{ // GPU crop polygon, relative to the material's double-precision crop origin.
				if(material.cropVertices && material.cropVertices.length >= 6){
					const cropOrigin = material.cropOrigin;
					this._cropNodeOffset[0] = world.elements[12] - (cropOrigin ? cropOrigin[0] : 0);
					this._cropNodeOffset[1] = world.elements[13] - (cropOrigin ? cropOrigin[1] : 0);
					shader.setUniform2f("uCropOffset", this._cropNodeOffset);

					const cropUniform = shader.uniforms?.["uCropVertices[0]"];
					const cropLocation = shader.uniformLocations?.["uCropVertices[0]"];
					if(cropUniform && cropLocation != null && cropUniform.cropVersion !== material.cropVerticesVersion){
						gl.uniform2fv(cropLocation, material.cropVertices);
						cropUniform.cropVersion = material.cropVerticesVersion;
					}
				}
			}

			//shader.setUniformMatrix4("modelMatrix", world);
			//shader.setUniformMatrix4("modelViewMatrix", worldView);
			shader.setUniform1f("uLevel", level);

			const now = performance.now();
			let fadeStart = this._nodeFadeStarts.get(node);
			if(fadeStart === undefined){
				fadeStart = now;
				this._nodeFadeStarts.set(node, fadeStart);
			}
			shader.setUniform1f("uFade", Math.min((now - fadeStart) / fadeDuration, 1));

			shader.setUniform1f("uNodeSpacing", node.geometryNode.estimatedSpacing);

			shader.setUniform1f("uPCIndex", i);
			// uBBSize

			if (shadowMaps.length > 0) {

				const lShadowMap = shader.uniformLocations["uShadowMap[0]"];

				shader.setUniform3f("uShadowColor", material.uniforms.uShadowColor.value);

				let bindingStart = 5;
				let bindingPoints = Array(shadowMaps.length).fill(bindingStart).map((a, i) => (a + i));
				gl.uniform1iv(lShadowMap, bindingPoints);

				for (let i = 0; i < shadowMaps.length; i++) {
					let shadowMap = shadowMaps[i];
					let bindingPoint = bindingPoints[i];
					let glTexture = this.threeRenderer.properties.get(shadowMap.target.texture).__webglTexture;

					gl.activeTexture(gl[`TEXTURE${bindingPoint}`]);
					gl.bindTexture(gl.TEXTURE_2D, glTexture);
				}

				{

					let worldViewMatrices = shadowMaps
						.map(sm => sm.camera.matrixWorldInverse)
						.map(view => new THREE.Matrix4().multiplyMatrices(view, world))

					let flattenedMatrices = [].concat(...worldViewMatrices.map(c => c.elements));
					const lWorldView = shader.uniformLocations["uShadowWorldView[0]"];
					gl.uniformMatrix4fv(lWorldView, false, flattenedMatrices);
				}

				{
					let flattenedMatrices = [].concat(...shadowMaps.map(sm => sm.camera.projectionMatrix.elements));
					const lProj = shader.uniformLocations["uShadowProj[0]"];
					gl.uniformMatrix4fv(lProj, false, flattenedMatrices);
				}
			}

			const geometry = node.geometryNode.geometry;

			if (!geometry) console.log('Missing geometry', node)
			if(geometry.attributes["gps-time"]){
				const bufferAttribute = geometry.attributes["gps-time"];
				const attGPS = octree.getAttribute("gps-time");
				const globalRange = attGPS?.range ?? bufferAttribute.potree?.range ?? [0, 1];

				const uniforms = normalizationUniforms(bufferAttribute.potree, globalRange);
				shader.setUniform1f("uGpsScale", uniforms.scale);
				shader.setUniform1f("uGpsOffset", uniforms.offset);

				const uFilterGPSTimeClipRange = material.uniforms.uFilterGPSTimeClipRange.value;
				shader.setUniform2f(
					"uFilterGPSTimeClipRange",
					normalizeFilterRange(uFilterGPSTimeClipRange, globalRange),
				);



				// // ranges in full gps coordinate system
				// const globalRange = attGPS.range;
				// const bufferRange = bufferAttribute.potree.range;

				// // ranges in [0, 1]
				// // normalizedGlobalRange = [0, 1]
				// // normalizedBufferRange: norm buffer within norm global range e.g. [0.2, 0.8]
				// const globalWidth = globalRange[1] - globalRange[0];
				// const normalizedBufferRange = [
				// 	(bufferRange[0] - globalRange[0]) / globalWidth,
				// 	(bufferRange[1] - globalRange[0]) / globalWidth,
				// ];

				// shader.setUniform2f("uNormalizedGpsBufferRange", normalizedBufferRange);

				// let uFilterGPSTimeClipRange = material.uniforms.uFilterGPSTimeClipRange.value;
				// let gpsCliPRangeMin = uFilterGPSTimeClipRange[0]
				// let gpsCliPRangeMax = uFilterGPSTimeClipRange[1]
				// shader.setUniform2f("uFilterGPSTimeClipRange", [gpsCliPRangeMin, gpsCliPRangeMax]);

				// shader.setUniform1f("uGpsScale", bufferAttribute.potree.scale);
				// shader.setUniform1f("uGpsOffset", bufferAttribute.potree.offset);
			}


			let webglBuffer: any = null;
			if(!this.buffers.has(geometry)){
				webglBuffer = this.createBuffer(geometry);
				this.buffers.set(geometry, webglBuffer);
			}else{
				webglBuffer = this.buffers.get(geometry);
				for(let attributeName in geometry.attributes){
					let attribute = geometry.attributes[attributeName];
					let vbo = webglBuffer.vbos.get(attributeName);

					if(!vbo || attribute.version > vbo.version){
						this.updateBuffer(geometry);
						break;
					}
				}
			}

			gl.bindVertexArray(webglBuffer.vao);

			let isExtraAttribute =
				attributeLocations[material.activeAttributeName] === undefined
				&& Object.keys(geometry.attributes).includes(material.activeAttributeName);

			if(isExtraAttribute){

				const attributeLocation = attributeLocations["aExtra"].location;

				for(const attributeName in geometry.attributes){
					const vbo = webglBuffer.vbos.get(attributeName);
					if (!vbo || !vbo.handle) continue;
					
					gl.bindBuffer(gl.ARRAY_BUFFER, vbo.handle);
					gl.disableVertexAttribArray(attributeLocation);
				}

				const attName = material.activeAttributeName;
				const bufferAttribute = geometry.attributes[attName];
				const vbo = webglBuffer.vbos.get(attName);

				if(bufferAttribute !== undefined && vbo !== undefined){
					let type = this.glTypeMapping.get(bufferAttribute.array.constructor);
					let normalized = bufferAttribute.normalized;

					gl.bindBuffer(gl.ARRAY_BUFFER, vbo.handle);
					gl.vertexAttribPointer(attributeLocation, bufferAttribute.itemSize, type, normalized, 0, 0);
					gl.enableVertexAttribArray(attributeLocation);
				}
				// aExtra disables the normal slots; force a full re-spec next node.
				webglBuffer.attributeProgram = null;

				{
					const attExtra = octree.pcoGeometry.pointAttributes.attributes
						.find(a => a.name === attName);
					const bufferAttribute = geometry.attributes[attName];

					const range = material.getRange(attName)
						?? attExtra?.range
						?? bufferAttribute?.potree?.range
						?? [0, 1];

					const uniforms = bufferAttribute?.potree
						? normalizationUniforms(bufferAttribute.potree, range)
						: (() => {
							// Legacy buffers are already normalized to initialRange.
							const initialRange = attExtra?.initialRange ?? range;
							const initialSize = initialRange[1] - initialRange[0] || 1;
							const globalSize = range[1] - range[0] || 1;
							const scale = initialSize / globalSize;
							const offset = -(range[0] - initialRange[0]) / initialSize;
							return {
								scale: Number.isFinite(scale) ? scale : 1,
								offset: Number.isFinite(offset) ? offset : 0,
							};
						})();

					shader.setUniform1f("uExtraScale", uniforms.scale);
					shader.setUniform1f("uExtraOffset", uniforms.offset);
				}

			}else if (webglBuffer.attributeProgram !== shader.program) {

				for(const attributeName in geometry.attributes){
					const bufferAttribute = geometry.attributes[attributeName];
					const vbo = webglBuffer.vbos.get(attributeName);
					if (!vbo || !vbo.handle) continue;

					if(attributeLocations[attributeName] !== undefined){
						const attributeLocation = attributeLocations[attributeName].location;

						let type = this.glTypeMapping.get(bufferAttribute.array.constructor);
						let normalized = bufferAttribute.normalized;
						
						gl.bindBuffer(gl.ARRAY_BUFFER, vbo.handle);
						gl.vertexAttribPointer(attributeLocation, bufferAttribute.itemSize, type, normalized, 0, 0);
						gl.enableVertexAttribArray(attributeLocation);
						
					}
				}
				webglBuffer.attributeProgram = shader.program;
			}

			let numPoints = webglBuffer.numElements;
			gl.drawArrays(gl.POINTS, 0, numPoints);

			i++;
		}

		gl.bindVertexArray(null);

		if ((runtime as any).measureTimings) {
			performance.mark("renderNodes-end");
			performance.measure("render.renderNodes", "renderNodes-start", "renderNodes-end");
		}
	}

	renderOctree(octree: any, nodes: any, camera: any, target: any = null, params: any = {}) {

		let gl = this.gl;

		let material = params.material ? params.material : octree.material;
		let shadowMaps = params.shadowMaps == null ? [] : params.shadowMaps;
		let view = camera.matrixWorldInverse;
		let viewInv = camera.matrixWorld;

		if(params.viewOverride){
			view = params.viewOverride;
			viewInv = view.clone().invert();
		}

		let proj = camera.projectionMatrix;
		if (!this._cachedProjectionValid || !this._cachedProjection.equals(proj)) {
			this._cachedProjectionInverse.copy(proj).invert();
			this._cachedProjection.copy(proj);
			this._cachedProjectionValid = true;
		}
		let projInv = this._cachedProjectionInverse;
		//let worldView = new THREE.Matrix4();

		let shader: any = null;
		let visibilityTextureData: any = null;

		let currentTextureBindingPoint = 0;

		if (material.pointSizeType >= 0) {
			if (material.pointSizeType === PointSizeType.ADAPTIVE ||
				material.activeAttributeName === "level of detail") {

				let vnNodes = (params.vnTextureNodes != null) ? params.vnTextureNodes : nodes;
				visibilityTextureData = octree.computeVisibilityTextureData(vnNodes, camera);

				const vnt = material.visibleNodesTexture;
				const data = vnt.image.data;
				data.set(visibilityTextureData.data);
				vnt.needsUpdate = true;

			}
		}

		{ // UPDATE SHADER AND TEXTURES
			this.watchMaterial(material);
			this.trackMaterialTextures(material);
			if (!this.shaders.has(material)) {
				let [vs, fs] = [material.vertexShader, material.fragmentShader];
				let shader = new Shader(gl, "pointcloud", vs, fs);

				this.shaders.set(material, shader);
			}

			shader = this.shaders.get(material);

			{
				let [vs, fs] = [material.vertexShader, material.fragmentShader];

				let numSnapshots = material.snapEnabled ? material.numSnapshots : 0;
				let numClipBoxes = (material.clipBoxes && material.clipBoxes.length) ? material.clipBoxes.length : 0;
				let numClipSpheres = (params.clipSpheres && params.clipSpheres.length) ? params.clipSpheres.length : 0;
				let numClipPolygons = (material.clipPolygons && material.clipPolygons.length) ? material.clipPolygons.length : 0;
				let numCropVertices = (material.cropVertices && material.cropVertices.length) ? (material.cropVertices.length >> 1) : 0;

				// Capabilities come from a node that is actually loaded; a declared
				// attribute without a bound buffer must not enable a culling filter.
				let attributeSource: Record<string, unknown> | null = null;
				for (const node of nodes) {
					const geometry = node?.geometryNode?.geometry ?? node?.geometry;
					if (geometry?.attributes) {
						attributeSource = geometry.attributes;
						break;
					}
				}
				if (!attributeSource) {
					const root = octree.pcoGeometry?.root;
					attributeSource = root?.isLoaded?.() ? root.geometry?.attributes ?? null : null;
				}

				let defines = [
					`#define num_shadowmaps ${shadowMaps.length}`,
					`#define num_snapshots ${numSnapshots}`,
					`#define num_clipboxes ${numClipBoxes}`,
					`#define num_clipspheres ${numClipSpheres}`,
					`#define num_clippolygons ${numClipPolygons}`,
					`#define num_cropvertices ${numCropVertices}`,
					...filterDefines(attributeSource),
				];

				let definesString = defines.join("\n");

				let vsVersionIndex = vs.indexOf("#version ");
				let fsVersionIndex = fs.indexOf("#version ");

				if(vsVersionIndex >= 0){
					vs = vs.replace(/(#version .*)/, `$1\n${definesString}`)
				}else{
					vs = `${definesString}\n${vs}`;
				}

				if(fsVersionIndex >= 0){
					fs = fs.replace(/(#version .*)/, `$1\n${definesString}`)
				}else{
					fs = `${definesString}\n${fs}`;
				}


				shader.update(vs, fs);

				material.needsUpdate = false;
			}

			for (let uniformName of Object.keys(material.uniforms)) {
				let uniform = material.uniforms[uniformName];

				let texture = uniform?.value;
				if (uniform?.type === "t" || texture?.isTexture || (texture && texture.image)) {
					if (!texture) {
						continue;
					}

					if (!this.textures.has(texture)) {
						let webglTexture = new WebGLTexture(gl, texture);

						this.textures.set(texture, webglTexture);
					}

					let webGLTexture = this.textures.get(texture);
					webGLTexture?.update();
				}
			}
		}

		gl.useProgram(shader.program);

		let transparent = false;
		if(params.transparent !== undefined){
			transparent = params.transparent && material.opacity < 1;
		}else{
			transparent = material.opacity < 1;
		}

		if (transparent){
			gl.enable(gl.BLEND);
			gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
			gl.depthMask(false);
			gl.disable(gl.DEPTH_TEST);
		} else {
			gl.disable(gl.BLEND);
			gl.depthMask(true);
			gl.enable(gl.DEPTH_TEST);
		}

		if(params.blendFunc !== undefined){
			gl.enable(gl.BLEND);
			gl.blendFunc(...params.blendFunc);
		}

		if(params.depthTest !== undefined){
			if(params.depthTest === true){
				gl.enable(gl.DEPTH_TEST);
			}else{
				gl.disable(gl.DEPTH_TEST);
			}
		}

		if(params.depthWrite !== undefined){
			 if(params.depthWrite === true){
				 gl.depthMask(true);
			 }else{
				 gl.depthMask(false);
			 }
			 
		}


		{ // UPDATE UNIFORMS
			shader.setUniformMatrix4("projectionMatrix", proj);
			shader.setUniformMatrix4("viewMatrix", view);
			shader.setUniformMatrix4("uViewInv", viewInv);
			shader.setUniformMatrix4("uProjInv", projInv);

			let screenWidth = target ? target.width : material.screenWidth;
			let screenHeight = target ? target.height : material.screenHeight;

			shader.setUniform1f("uScreenWidth", screenWidth);
			shader.setUniform1f("uScreenHeight", screenHeight);
			shader.setUniform1f("fov", camera instanceof THREE.OrthographicCamera ? Math.PI / 3 : Math.PI * camera.fov / 180);
			shader.setUniform1f("near", camera.near);
			shader.setUniform1f("far", camera.far);
			
			if(camera instanceof THREE.OrthographicCamera){
				shader.setUniform("uUseOrthographicCamera", true);
				shader.setUniform("uOrthoWidth", camera.right - camera.left); 
				shader.setUniform("uOrthoHeight", camera.top - camera.bottom);
			}else{
				shader.setUniform("uUseOrthographicCamera", false);
			}

			if(material.clipBoxes.length + material.clipPolygons.length === 0){
				shader.setUniform1i("clipTask", ClipTask.NONE);
			}else{
				shader.setUniform1i("clipTask", material.clipTask);
			}

			shader.setUniform1i("clipMethod", material.clipMethod);

			if (material.clipBoxes && material.clipBoxes.length > 0) {
				//let flattenedMatrices = [].concat(...material.clipBoxes.map(c => c.inverse.elements));

				//const lClipBoxes = shader.uniformLocations["clipBoxes[0]"];
				//gl.uniformMatrix4fv(lClipBoxes, false, flattenedMatrices);

				const lClipBoxes = shader.uniformLocations["clipBoxes[0]"];
				gl.uniformMatrix4fv(lClipBoxes, false, material.uniforms.clipBoxes.value);

				shader.setUniform2f("clipSelected", material.clipSelected);
				shader.setUniform2f("clipHighlight", material.clipHighlight);
			}

			// TODO CLIPSPHERES
			if(params.clipSpheres && params.clipSpheres.length > 0){

				let clipSpheres = params.clipSpheres;

				let matrices: any[] = [];
				for(let clipSphere of clipSpheres){
					//let mScale = new THREE.Matrix4().makeScale(...clipSphere.scale.toArray());
					//let mTranslate = new THREE.Matrix4().makeTranslation(...clipSphere.position.toArray());

					//let clipToWorld = new THREE.Matrix4().multiplyMatrices(mTranslate, mScale);
					let clipToWorld = clipSphere.matrixWorld;
					let viewToWorld = camera.matrixWorld;
					let worldToClip = clipToWorld.clone().invert();

					let viewToClip = new THREE.Matrix4().multiplyMatrices(worldToClip, viewToWorld);

					matrices.push(viewToClip);
				}

				let flattenedMatrices: any = [].concat(...matrices.map((matrix: any) => matrix.elements));

				const lClipSpheres = shader.uniformLocations["uClipSpheres[0]"];
				gl.uniformMatrix4fv(lClipSpheres, false, flattenedMatrices);
				
				//const lClipSpheres = shader.uniformLocations["uClipSpheres[0]"];
				//gl.uniformMatrix4fv(lClipSpheres, false, material.uniforms.clipSpheres.value);
			}


			shader.setUniform1f("size", material.size);
			shader.setUniform1f("maxSize", material.uniforms.maxSize.value);
			shader.setUniform1f("minSize", material.uniforms.minSize.value);


			// uniform float uPCIndex
			shader.setUniform1f("uOctreeSpacing", material.spacing);
			shader.setUniform("uOctreeSize", material.uniforms.octreeSize.value);


			//uniform vec3 uColor;
			shader.setUniform3f("uColor", material.color.toArray());
			//uniform float opacity;
			shader.setUniform1f("uOpacity", material.opacity);

			shader.setUniform2f("elevationRange", material.elevationRange);
			shader.setUniform2f("intensityRange", material.intensityRange);


			shader.setUniform3f("uIntensity_gbc", [
				material.intensityGamma, 
				material.intensityBrightness, 
				material.intensityContrast
			]);

			shader.setUniform3f("uRGB_gbc", [
				material.rgbGamma, 
				material.rgbBrightness, 
				material.rgbContrast
			]);

			shader.setUniform1f("uTransition", material.transition);
			shader.setUniform1f("wRGB", material.weightRGB);
			shader.setUniform1f("wIntensity", material.weightIntensity);
			shader.setUniform1f("wElevation", material.weightElevation);
			shader.setUniform1f("wClassification", material.weightClassification);
			shader.setUniform1f("wReturnNumber", material.weightReturnNumber);
			shader.setUniform1f("wSourceID", material.weightSourceID);

			shader.setUniform("backfaceCulling", material.uniforms.backfaceCulling.value);

			const getWebGLTexture = (texture: any) => {
				if (!texture) return null;
				if (!this.textures.has(texture)) {
					this.textures.set(texture, new WebGLTexture(gl, texture));
				}
				const wt = this.textures.get(texture);
				wt?.update();
				return wt;
			};

			let vnWebGLTexture = getWebGLTexture(material.visibleNodesTexture);
			if(vnWebGLTexture){
				shader.setUniform1i("visibleNodesTexture", currentTextureBindingPoint);
				gl.activeTexture(gl.TEXTURE0 + currentTextureBindingPoint);
				gl.bindTexture(vnWebGLTexture.target, vnWebGLTexture.id);
				currentTextureBindingPoint++;
			}

			let gradientTexture = getWebGLTexture(material.gradientTexture);
			if(gradientTexture){
				shader.setUniform1i("gradient", currentTextureBindingPoint);
				gl.activeTexture(gl.TEXTURE0 + currentTextureBindingPoint);
				gl.bindTexture(gradientTexture.target, gradientTexture.id);

				const repeat = material.elevationGradientRepeat;
				if(repeat === ElevationGradientRepeat.REPEAT){
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_S, gl.REPEAT);
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_T, gl.REPEAT);
				}else if(repeat === ElevationGradientRepeat.MIRRORED_REPEAT){
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
				}else{
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
					gl.texParameteri(gradientTexture.target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				}
				currentTextureBindingPoint++;
			}

			let classificationTexture = getWebGLTexture(material.classificationTexture);
			if(classificationTexture){
				shader.setUniform1i("classificationLUT", currentTextureBindingPoint);
				gl.activeTexture(gl.TEXTURE0 + currentTextureBindingPoint);
				gl.bindTexture(classificationTexture.target, classificationTexture.id);
				currentTextureBindingPoint++;
			}

			let matcapTexture = getWebGLTexture(material.matcapTexture);
			if(matcapTexture){
				shader.setUniform1i("matcapTextureUniform", currentTextureBindingPoint);
				gl.activeTexture(gl.TEXTURE0 + currentTextureBindingPoint);
				gl.bindTexture(matcapTexture.target, matcapTexture.id);
				currentTextureBindingPoint++;
			}


			if (material.snapEnabled === true) {

				{
					const lSnapshot = shader.uniformLocations["uSnapshot[0]"];
					const lSnapshotDepth = shader.uniformLocations["uSnapshotDepth[0]"];

					let bindingStart = currentTextureBindingPoint;
					let lSnapshotBindingPoints = Array(5).fill(bindingStart).map((a, i) => (a + i));
					let lSnapshotDepthBindingPoints = Array(5)
						.fill(1 + Math.max(...lSnapshotBindingPoints))
						.map((a, i) => (a + i));
					currentTextureBindingPoint = 1 + Math.max(...lSnapshotDepthBindingPoints);

					gl.uniform1iv(lSnapshot, lSnapshotBindingPoints);
					gl.uniform1iv(lSnapshotDepth, lSnapshotDepthBindingPoints);

					for (let i = 0; i < 5; i++) {
						let texture = material.uniforms[`uSnapshot`].value[i];
						let textureDepth = material.uniforms[`uSnapshotDepth`].value[i];

						if (!texture) {
							break;
						}

						let snapTexture = this.threeRenderer.properties.get(texture).__webglTexture;
						let snapTextureDepth = this.threeRenderer.properties.get(textureDepth).__webglTexture;

						let bindingPoint = lSnapshotBindingPoints[i];
						let depthBindingPoint = lSnapshotDepthBindingPoints[i];

						gl.activeTexture(gl[`TEXTURE${bindingPoint}`]);
						gl.bindTexture(gl.TEXTURE_2D, snapTexture);

						gl.activeTexture(gl[`TEXTURE${depthBindingPoint}`]);
						gl.bindTexture(gl.TEXTURE_2D, snapTextureDepth);
					}
				}

				{
					let flattenedMatrices = [].concat(...material.uniforms.uSnapView.value.map(c => c.elements));
					const lSnapView = shader.uniformLocations["uSnapView[0]"];
					gl.uniformMatrix4fv(lSnapView, false, flattenedMatrices);
				}
				{
					let flattenedMatrices = [].concat(...material.uniforms.uSnapProj.value.map(c => c.elements));
					const lSnapProj = shader.uniformLocations["uSnapProj[0]"];
					gl.uniformMatrix4fv(lSnapProj, false, flattenedMatrices);
				}
				{
					let flattenedMatrices = [].concat(...material.uniforms.uSnapProjInv.value.map(c => c.elements));
					const lSnapProjInv = shader.uniformLocations["uSnapProjInv[0]"];
					gl.uniformMatrix4fv(lSnapProjInv, false, flattenedMatrices);
				}
				{
					let flattenedMatrices = [].concat(...material.uniforms.uSnapViewInv.value.map(c => c.elements));
					const lSnapViewInv = shader.uniformLocations["uSnapViewInv[0]"];
					gl.uniformMatrix4fv(lSnapViewInv, false, flattenedMatrices);
				}

			}
		}

		this.renderNodes(octree, nodes, visibilityTextureData, camera, target, shader, params);

		gl.activeTexture(gl.TEXTURE2);
		gl.bindTexture(gl.TEXTURE_2D, null);
		gl.activeTexture(gl.TEXTURE0);
	}

	render(scene: any, camera: any, target: any = null, params: any = {}) {

		const gl = this.gl;

		if (scene && typeof scene.updateMatrixWorld === 'function') {
			scene.updateMatrixWorld(true);
		}

		// PREPARE 
		if (target != null) {
			this.threeRenderer.setRenderTarget(target);
		}

		//camera.updateProjectionMatrix();
		// camera.matrixWorldInverse.invert(camera.matrixWorld);

		const traversalResult = this.traverse(scene);


		// RENDER
		for (const octree of traversalResult.octrees) {
			octree.updateMatrixWorld?.(true);
			let nodes = (octree as any).visibleNodes;
			this.renderOctree(octree, nodes, camera, target, params);
		}


		// CLEANUP
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, null);
		gl.bindBuffer(gl.ARRAY_BUFFER, null);
		gl.bindVertexArray(null);

		this.threeRenderer.resetState();
	}



};

export { Renderer as PotreeRenderer };








