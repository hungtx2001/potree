import * as THREE from 'three';
import { NormalizationMaterial } from '../materials/NormalizationMaterial.js';
import { NormalizationEDLMaterial } from '../materials/NormalizationEDLMaterial.js';
import { PointCloudMaterial } from '../materials/PointCloudMaterial.js';
import { PointShape } from '../types.js';
import { SphereVolume } from '../tools/Volume.js';
import { Utils } from '../utils/Utils.js';

export class HQSplatRenderer {
	viewer: any;
	depthMaterials: Map<any, PointCloudMaterial>;
	attributeMaterials: Map<any, PointCloudMaterial>;
	normalizationMaterial: NormalizationMaterial | null;
	normalizationEDLMaterial: NormalizationEDLMaterial | null;
	rtDepth!: THREE.WebGLRenderTarget;
	rtAttribute!: THREE.WebGLRenderTarget;
	gl: WebGLRenderingContext | WebGL2RenderingContext;
	initialized: boolean;
	useEDL: boolean = false;
	/** HQ splatting renders circular weighted kernels; other shapes are not supported. */
	static readonly SUPPORTED_SHAPES: ReadonlySet<PointShape> = new Set([PointShape.CIRCLE]);
	private unsupportedWarnings = new Set<string>();

	constructor(viewer: any) {
		this.viewer = viewer;
		this.depthMaterials = new Map();
		this.attributeMaterials = new Map();
		this.normalizationMaterial = null;
		this.normalizationEDLMaterial = null;
		this.gl = viewer.renderer.getContext();
		this.initialized = false;
	}

	init(): void {
		if (this.initialized) {
			return;
		}

		this.normalizationMaterial = new NormalizationMaterial();
		this.normalizationMaterial.depthTest = true;
		this.normalizationMaterial.depthWrite = true;
		this.normalizationMaterial.transparent = true;

		this.normalizationEDLMaterial = new NormalizationEDLMaterial();
		this.normalizationEDLMaterial.depthTest = true;
		this.normalizationEDLMaterial.depthWrite = true;
		this.normalizationEDLMaterial.transparent = true;

		this.rtDepth = new THREE.WebGLRenderTarget(1024, 1024, {
			minFilter: THREE.NearestFilter,
			magFilter: THREE.NearestFilter,
			format: THREE.RGBAFormat,
			type: THREE.FloatType,
			depthTexture: new THREE.DepthTexture(1024, 1024, THREE.UnsignedIntType)
		});

		this.rtAttribute = new THREE.WebGLRenderTarget(1024, 1024, {
			minFilter: THREE.NearestFilter,
			magFilter: THREE.NearestFilter,
			format: THREE.RGBAFormat,
			type: THREE.FloatType,
			depthTexture: this.rtDepth.depthTexture,
		});

		this.initialized = true;
	}

	/** Capability source of truth for UI that cannot hold the renderer instance. */
	static isPointShapeSupported(shape: PointShape): boolean {
		return HQSplatRenderer.SUPPORTED_SHAPES.has(shape);
	}

	/** HQ composites weighted splats at full opacity; per-cloud opacity is not applied. */
	static isOpacitySupported(opacity: number): boolean {
		return opacity === 1;
	}

	supportsPointShape(shape: PointShape): boolean {
		return HQSplatRenderer.isPointShapeSupported(shape);
	}

	supportsOpacity(opacity: number): boolean {
		return HQSplatRenderer.isOpacitySupported(opacity);
	}

	/** Surface a user setting HQ cannot honour instead of silently overwriting it. */
	private reportUnsupported(pointcloud: any, property: 'shape' | 'opacity', value: number): void {
		const key = `${pointcloud.id ?? pointcloud.name ?? ''}:${property}:${value}`;
		if (this.unsupportedWarnings.has(key)) return;
		this.unsupportedWarnings.add(key);
		console.warn(
			`[HQSplatRenderer] ${property} is not supported in HQ splat mode; rendering with ${property === 'shape' ? 'CIRCLE' : 'opacity 1'}.`,
		);
		this.viewer.dispatchEvent({
			type: 'hq_unsupported',
			viewer: this.viewer,
			pointcloud,
			property,
			value,
		});
	}

	/** Drop the materials owned for one cloud; the renderer cache releases their GL programs. */
	removePointCloud(pointcloud: any): void {
		for (const map of [this.depthMaterials, this.attributeMaterials]) {
			const material = map.get(pointcloud);
			material?.dispose?.();
			map.delete(pointcloud);
		}
	}

	/** Release every per-cloud material; render targets stay warm for the next render. */
	reset(): void {
		for (const map of [this.depthMaterials, this.attributeMaterials]) {
			for (const material of map.values()) {
				material?.dispose?.();
			}
			map.clear();
		}
	}

	/** Terminal teardown: owned materials, render targets and normalization materials. */
	dispose(): void {
		this.reset();
		this.normalizationMaterial?.dispose?.();
		this.normalizationEDLMaterial?.dispose?.();
		this.normalizationMaterial = null;
		this.normalizationEDLMaterial = null;
		this.rtDepth?.dispose?.();
		this.rtAttribute?.dispose?.();
		this.initialized = false;
	}

	resize(width: number, height: number): void {
		width = Math.max(1, Math.floor(width));
		height = Math.max(1, Math.floor(height));
		this.rtDepth.setSize(width, height);
		this.rtAttribute.setSize(width, height);
	}

	clearTargets(): void {
		const { renderer } = this.viewer;
		const oldTarget = renderer.getRenderTarget();

		renderer.setClearColor(0x000000, 0);

		renderer.setRenderTarget(this.rtDepth);
		renderer.clear(true, true, true);

		renderer.setRenderTarget(this.rtAttribute);
		renderer.clear(true, true, true);

		renderer.setRenderTarget(oldTarget);
	}

	clear(): void {
		this.init();
		const { renderer, background } = this.viewer;

		if (background === 'skybox' || background === 'gradient') {
			renderer.setClearColor(0x000000, 0);
		} else if (background === 'black') {
			renderer.setClearColor(0x000000, 1);
		} else if (background === 'white') {
			renderer.setClearColor(0xFFFFFF, 1);
		} else {
			renderer.setClearColor(0x000000, 0);
		}

		renderer.clear();
		this.clearTargets();
	}

	render(params: { camera?: THREE.Camera } = {}): void {
		this.init();

		const viewer = this.viewer;
		const camera = params.camera ? params.camera : viewer.scene.getActiveCamera();
		const { width, height } = viewer.renderer.getSize(new THREE.Vector2());

		viewer.dispatchEvent({ type: 'render.pass.begin', viewer });

		this.resize(width, height);

		const visiblePointClouds = viewer.scene.pointclouds.filter((pc: any) => pc.visible);
		const originalMaterials = new Map<any, any>();

		for (const pointcloud of visiblePointClouds) {
			const userMaterial = pointcloud.material;
			originalMaterials.set(pointcloud, userMaterial);
			if (!this.supportsPointShape(userMaterial.shape)) {
				this.reportUnsupported(pointcloud, 'shape', userMaterial.shape);
			}
			if (!this.supportsOpacity(userMaterial.opacity)) {
				this.reportUnsupported(pointcloud, 'opacity', userMaterial.opacity);
			}

			if (!this.attributeMaterials.has(pointcloud)) {
				const attributeMaterial = new PointCloudMaterial();
				this.attributeMaterials.set(pointcloud, attributeMaterial);
			}

			if (!this.depthMaterials.has(pointcloud)) {
				const depthMaterial = new PointCloudMaterial();
				depthMaterial.setDefine('depth_pass', '#define hq_depth_pass');
				depthMaterial.setDefine('use_edl', '#define use_edl');
				this.depthMaterials.set(pointcloud, depthMaterial);
			}
		}

		// DEPTH PASS
		for (const pointcloud of visiblePointClouds) {
			const octreeSize = pointcloud.pcoGeometry.boundingBox.getSize(new THREE.Vector3()).x;
			const material = originalMaterials.get(pointcloud);
			const depthMaterial = this.depthMaterials.get(pointcloud)!;

			depthMaterial.size = material.size;
			depthMaterial.minSize = material.minSize;
			depthMaterial.maxSize = material.maxSize;

			depthMaterial.pointSizeType = material.pointSizeType;
			depthMaterial.visibleNodesTexture = material.visibleNodesTexture;
			depthMaterial.weighted = false;
			depthMaterial.screenWidth = width;
			depthMaterial.shape = PointShape.CIRCLE;
			depthMaterial.screenHeight = height;
			depthMaterial.uniforms.visibleNodes.value = material.visibleNodesTexture;
			depthMaterial.uniforms.octreeSize.value = octreeSize;
			depthMaterial.spacing = pointcloud.pcoGeometry.spacing;
			depthMaterial.classification = material.classification;
			if (depthMaterial.uniforms.classificationLUT?.value?.image && material.uniforms.classificationLUT?.value?.image) {
				depthMaterial.uniforms.classificationLUT.value.image.data = material.uniforms.classificationLUT.value.image.data;
				depthMaterial.classificationTexture.needsUpdate = true;
			}

			depthMaterial.uniforms.uFilterReturnNumberRange.value = material.uniforms.uFilterReturnNumberRange.value;
			depthMaterial.uniforms.uFilterNumberOfReturnsRange.value = material.uniforms.uFilterNumberOfReturnsRange.value;
			depthMaterial.uniforms.uFilterGPSTimeClipRange.value = material.uniforms.uFilterGPSTimeClipRange.value;
			depthMaterial.uniforms.uFilterPointSourceIDClipRange.value = material.uniforms.uFilterPointSourceIDClipRange.value;

			depthMaterial.clipTask = material.clipTask;
			depthMaterial.clipMethod = material.clipMethod;
			depthMaterial.setClipBoxes(material.clipBoxes);
			depthMaterial.setClipPolygons(material.clipPolygons);
			depthMaterial.adoptCropPolygon(material);
			depthMaterial.setClipSelected(material.clipSelected);
			depthMaterial.setClipHighlight(material.clipHighlight);

			pointcloud.material = depthMaterial;
		}

		viewer.pRenderer.render(viewer.scene.scenePointCloud, camera, this.rtDepth, {
			clipSpheres: viewer.scene.volumes.filter((v: any) => (v instanceof SphereVolume)),
		});

		// ATTRIBUTE PASS
		for (const pointcloud of visiblePointClouds) {
			const octreeSize = pointcloud.pcoGeometry.boundingBox.getSize(new THREE.Vector3()).x;
			const material = originalMaterials.get(pointcloud);
			const attributeMaterial = this.attributeMaterials.get(pointcloud)!;

			attributeMaterial.size = material.size;
			attributeMaterial.minSize = material.minSize;
			attributeMaterial.maxSize = material.maxSize;

			attributeMaterial.pointSizeType = material.pointSizeType;
			attributeMaterial.activeAttributeName = material.activeAttributeName;
			attributeMaterial.visibleNodesTexture = material.visibleNodesTexture;
			attributeMaterial.weighted = true;
			attributeMaterial.screenWidth = width;
			attributeMaterial.screenHeight = height;
			attributeMaterial.shape = PointShape.CIRCLE;
			attributeMaterial.uniforms.visibleNodes.value = material.visibleNodesTexture;
			attributeMaterial.uniforms.octreeSize.value = octreeSize;
			attributeMaterial.spacing = pointcloud.pcoGeometry.spacing;
			attributeMaterial.classification = material.classification;
			if (attributeMaterial.uniforms.classificationLUT?.value?.image && material.uniforms.classificationLUT?.value?.image) {
				attributeMaterial.uniforms.classificationLUT.value.image.data = material.uniforms.classificationLUT.value.image.data;
				attributeMaterial.classificationTexture.needsUpdate = true;
			}

			attributeMaterial.uniforms.uFilterReturnNumberRange.value = material.uniforms.uFilterReturnNumberRange.value;
			attributeMaterial.uniforms.uFilterNumberOfReturnsRange.value = material.uniforms.uFilterNumberOfReturnsRange.value;
			attributeMaterial.uniforms.uFilterGPSTimeClipRange.value = material.uniforms.uFilterGPSTimeClipRange.value;
			attributeMaterial.uniforms.uFilterPointSourceIDClipRange.value = material.uniforms.uFilterPointSourceIDClipRange.value;

			attributeMaterial.elevationGradientRepeat = material.elevationGradientRepeat;
			attributeMaterial.elevationRange = material.elevationRange;
			attributeMaterial.gradient = material.gradient;
			attributeMaterial.matcap = material.matcap;

			attributeMaterial.intensityRange = material.intensityRange;
			attributeMaterial.intensityGamma = material.intensityGamma;
			attributeMaterial.intensityContrast = material.intensityContrast;
			attributeMaterial.intensityBrightness = material.intensityBrightness;

			attributeMaterial.rgbGamma = material.rgbGamma;
			attributeMaterial.rgbContrast = material.rgbContrast;
			attributeMaterial.rgbBrightness = material.rgbBrightness;

			attributeMaterial.weightRGB = material.weightRGB;
			attributeMaterial.weightIntensity = material.weightIntensity;
			attributeMaterial.weightElevation = material.weightElevation;
			attributeMaterial.weightClassification = material.weightClassification;
			attributeMaterial.weightReturnNumber = material.weightReturnNumber;
			attributeMaterial.weightSourceID = material.weightSourceID;

			attributeMaterial.color = material.color;
			attributeMaterial.clipTask = material.clipTask;
			attributeMaterial.clipMethod = material.clipMethod;
			attributeMaterial.setClipBoxes(material.clipBoxes);
			attributeMaterial.setClipPolygons(material.clipPolygons);
			attributeMaterial.adoptCropPolygon(material);
			attributeMaterial.setClipSelected(material.clipSelected);
			attributeMaterial.setClipHighlight(material.clipHighlight);

			pointcloud.material = attributeMaterial;
		}

		const gl = this.gl;
		viewer.renderer.setRenderTarget(null);
		viewer.pRenderer.render(viewer.scene.scenePointCloud, camera, this.rtAttribute, {
			clipSpheres: viewer.scene.volumes.filter((v: any) => (v instanceof SphereVolume)),
			blendFunc: [gl.SRC_ALPHA, gl.ONE],
			depthWrite: false
		});

		for (const [pointcloud, material] of originalMaterials) {
			pointcloud.material = material;
		}

		viewer.renderer.setRenderTarget(null);
		if (viewer.background === 'skybox' && viewer.skybox) {
			viewer.renderer.setClearColor(0x000000, 0);
			viewer.renderer.clear();
			viewer.skybox.camera.rotation.copy(viewer.scene.cameraP.rotation);
			viewer.skybox.camera.fov = viewer.scene.cameraP.fov;
			viewer.skybox.camera.aspect = viewer.scene.cameraP.aspect;

			viewer.skybox.parent.rotation.x = 0;
			viewer.skybox.parent.updateMatrixWorld();

			viewer.skybox.camera.updateProjectionMatrix();
			viewer.renderer.render(viewer.skybox.scene, viewer.skybox.camera);
		} else if (viewer.background === 'gradient') {
			viewer.renderer.setClearColor(0x000000, 0);
			viewer.renderer.clear();
			viewer.renderer.render(viewer.scene.sceneBG, viewer.scene.cameraBG);
		} else if (viewer.background === 'black') {
			viewer.renderer.setClearColor(0x000000, 1);
			viewer.renderer.clear();
		} else if (viewer.background === 'white') {
			viewer.renderer.setClearColor(0xFFFFFF, 1);
			viewer.renderer.clear();
		} else {
			viewer.renderer.setClearColor(0x000000, 0);
			viewer.renderer.clear();
		}

		// NORMALIZATION PASS
		const normalizationMaterial: any = this.useEDL ? this.normalizationEDLMaterial : this.normalizationMaterial;

		if (this.useEDL && normalizationMaterial) {
			normalizationMaterial.uniforms.edlStrength.value = viewer.edlStrength;
			normalizationMaterial.uniforms.radius.value = viewer.edlRadius;
			normalizationMaterial.uniforms.screenWidth.value = width;
			normalizationMaterial.uniforms.screenHeight.value = height;
			normalizationMaterial.uniforms.uEDLMap.value = this.rtDepth.texture;
		}

		if (normalizationMaterial) {
			normalizationMaterial.uniforms.uWeightMap.value = this.rtAttribute.texture;
			normalizationMaterial.uniforms.uDepthMap.value = this.rtAttribute.depthTexture;
			Utils.screenPass.render(viewer.renderer, normalizationMaterial);
		}

		viewer.renderer.render(viewer.scene.scene, camera);
		viewer.dispatchEvent({ type: 'render.pass.scene', viewer });

		viewer.renderer.clearDepth();
		viewer.transformationTool?.update();
		viewer.dispatchEvent({ type: 'render.pass.perspective_overlay', viewer });

		if (viewer.controls?.sceneControls) {
			viewer.renderer.render(viewer.controls.sceneControls, camera);
		}
		if (viewer.clippingTool?.sceneVolume) {
			viewer.renderer.render(viewer.clippingTool.sceneVolume, camera);
		}
		if (viewer.transformationTool?.scene) {
			viewer.renderer.render(viewer.transformationTool.scene, camera);
		}

		if (viewer.navigationCube) {
			viewer.renderer.setViewport(
				width - viewer.navigationCube.width,
				height - viewer.navigationCube.width,
				viewer.navigationCube.width,
				viewer.navigationCube.width
			);
			viewer.renderer.render(viewer.navigationCube, viewer.navigationCube.camera);
			viewer.renderer.setViewport(0, 0, width, height);
		}

		viewer.dispatchEvent({ type: 'render.pass.end', viewer });
	}
}
