import * as THREE from "../../libs/three.js/build/three.module.js";
import {Line2} from "../../libs/three.js/lines/Line2.js";
import {LineGeometry} from "../../libs/three.js/lines/LineGeometry.js";
import {LineMaterial} from "../../libs/three.js/lines/LineMaterial.js";
import {Annotation} from "../Annotation.js";
import {Utils} from "../utils.js";
import {EventDispatcher} from "../EventDispatcher.js";

export class AnnotationTool extends EventDispatcher {
  constructor(viewer) {
    super();

    this.viewer = viewer;
    this.renderer = viewer.renderer;

    this.sg = new THREE.SphereGeometry(0.1);
    this.sm = new THREE.MeshNormalMaterial();
    this.s = new THREE.Mesh(this.sg, this.sm);
  }

  startInsertion(args = {}) {
    let domElement = this.viewer.renderer.domElement;

    let annotation = new Annotation({
      position: [589748.270, 231444.540, 753.675],
      title: "Annotation Title",
      description: `Annotation Description`
    });
    this.dispatchEvent({type: 'start_inserting_annotation', annotation: annotation});

    const annotations = this.viewer.scene.annotations;
    annotations.add(annotation);

    let callbacks = {
      cancel: null,
      finish: null,
    };

    let insertionCallback = (e) => {
      if ( e.button === THREE.MOUSE.LEFT ) {
        callbacks.finish();
      } else if ( e.button === THREE.MOUSE.RIGHT ) {
        callbacks.cancel();
      }
    };

    callbacks.cancel = e => {
      annotations.remove(annotation);

      domElement.removeEventListener('mouseup', insertionCallback, true);
    };

    callbacks.finish = e => {
      domElement.removeEventListener('mouseup', insertionCallback, true);
    };

    domElement.addEventListener('mouseup', insertionCallback, true);

    let drag = (e) => {
      let I = Utils.getMousePointCloudIntersection(
        e.drag.end,
        e.viewer.scene.getActiveCamera(),
        e.viewer,
        e.viewer.scene.pointclouds,
        {pickClipped: true});

      if ( I ) {
        this.s.position.copy(I.location);

        annotation.position.copy(I.location);
      }
    };

    let drop = (e) => {
      this.viewer.scene.scene.remove(this.s);
      this.s.removeEventListener("drag", drag);
      this.s.removeEventListener("drop", drop);
    };

    this.s.addEventListener('drag', drag);
    this.s.addEventListener('drop', drop);

    this.viewer.scene.scene.add(this.s);
    this.viewer.inputHandler.startDragging(this.s);

    return annotation;
  }

  startLookAt(annotation) {
    const domElement = this.viewer.renderer.domElement;
    const start = annotation.cameraTarget ? annotation.cameraTarget.clone() : new THREE.Vector3();
    if ( !annotation.cameraTarget ) {
      annotation.cameraTarget = start.clone();
    }

    const geometry = new LineGeometry();
    geometry.setPositions([0, 0, 0, 0, 0, 1]);
    const line = new Line2(geometry, new LineMaterial({
      color: 0xffffff,
      linewidth: 2,
      resolution: this.viewer.renderer.getSize(new THREE.Vector2()),
      dashSize: 0.01,
      gapSize: 0.01,
      transparent: true,
      opacity: 0.5
    }));
    line.material.defines.USE_DASH = "";
    line.computeLineDistances();
    line.visible = false;
    if ( annotation.marker && annotation.marker.parent ) {
      annotation.marker.parent.add(line);
    } else {
      this.viewer.scene.scene.add(line);
    }

    const insertionCallback = (e) => {
      if ( e.button === THREE.MOUSE.RIGHT ) {
        annotation.cameraTarget.copy(start);
      } else if ( e.button === THREE.MOUSE.LEFT ) {
        if ( annotation.position ) {
          annotation.position.copy(annotation.cameraTarget);
        }
        if ( annotation.cameraPosition && this.viewer.scene.view.position.distanceTo(annotation.cameraPosition) < 0.01 ) {
          this.viewer.scene.view.lookAt(annotation.cameraTarget);
        }
      }
      domElement.removeEventListener('mouseup', insertionCallback, true);
    };
    domElement.addEventListener('mouseup', insertionCallback, true);

    const escape = (e) => {
      if ( e.key === 'Escape' ) {
        domElement.dispatchEvent(new MouseEvent('mouseup', {button: 2, bubbles: true}));
      }
    };
    document.addEventListener('keydown', escape);

    const drag = (e) => {
      const I = Utils.getMousePointCloudIntersection(
        e.drag.end,
        e.viewer.scene.getActiveCamera(),
        e.viewer,
        e.viewer.scene.pointclouds,
        {pickClipped: true}
      );

      if ( I ) {
        this.s.position.copy(I.location);
        annotation.cameraTarget.copy(I.location);

        if ( annotation.cameraPosition ) {
          line.position.copy(annotation.cameraPosition);
          line.lookAt(I.location);
          line.scale.set(1, 1, annotation.cameraPosition.distanceTo(I.location));
          line.visible = true;
        }
      }
    };

    const drop = () => {
      this.viewer.scene.scene.remove(this.s);
      this.s.magnify = false;
      if ( line.parent ) line.parent.remove(line);
      document.removeEventListener('keydown', escape);
      this.s.removeEventListener('drag', drag);
      this.s.removeEventListener('drop', drop);
    };

    this.s.addEventListener('drag', drag);
    this.s.addEventListener('drop', drop);

    this.s.magnify = true;
    this.viewer.scene.scene.add(this.s);
    this.viewer.inputHandler.startDragging(this.s);
  }

  update() {
    // let camera = this.viewer.scene.getActiveCamera();
    // let domElement = this.renderer.domElement;
    // let measurements = this.viewer.scene.measurements;

    // const renderAreaSize = this.renderer.getSize(new THREE.Vector2());
    // let clientWidth = renderAreaSize.width;
    // let clientHeight = renderAreaSize.height;

  }

  render() {
    //this.viewer.renderer.render(this.scene, this.viewer.scene.getActiveCamera());
  }
}
