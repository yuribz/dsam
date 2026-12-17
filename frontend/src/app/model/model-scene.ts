import { NgZone } from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type Primitive = 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus';
export type Mode = 'translate' | 'rotate' | 'scale';
export type Vec3 = [number, number, number];
export type TransformGroup = 'position' | 'rotation' | 'scale';

/** What the properties panel shows about the selected thing. Rotation is in degrees. */
export interface SelectionInfo {
  name: string;
  kind: 'object' | 'light';
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  color: string | null;
  /** Only for lights. */
  intensity: number | null;
}

const AXES = ['x', 'y', 'z'] as const;
const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Owns everything Three.js: the scene, camera, controls, selection, lights and export.
 * The Angular component only calls methods here and shows what `onSelectionChange` reports.
 *
 * Two groups matter:
 *  - `content`      the model you are making. This is what gets saved and exported.
 *  - `lightsGroup`  point lights for previewing. Never exported.
 */
export class ModelScene {
  /** Called whenever the selection or the selected object's transform changes. */
  onSelectionChange: (info: SelectionInfo | null) => void = () => {};

  private renderer!: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  private orbit!: OrbitControls;
  private transform!: TransformControls;
  private readonly raycaster = new THREE.Raycaster();

  private readonly content = new THREE.Group();
  private readonly lightsGroup = new THREE.Group();
  private readonly ambient = new THREE.HemisphereLight(0xffffff, 0x445566, 1.4);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1.6);
  private ground!: THREE.Mesh;

  private selected: THREE.Object3D | null = null;
  private clipboard: THREE.Object3D | null = null;
  private shadowsOn = false;
  private host!: HTMLElement;
  private resizeObserver?: ResizeObserver;
  private downAt: { x: number; y: number } | null = null;

  constructor(private readonly zone: NgZone) {}

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  init(host: HTMLElement) {
    this.host = host;
    this.camera.position.set(3, 3, 5);
    this.camera.lookAt(0, 0, 0);

    this.sun.position.set(5, 10, 7);
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    Object.assign(this.sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 40 });

    // An invisible floor that only shows shadows, so they have something to land on.
    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.ShadowMaterial({ opacity: 0.25 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = 0.001;
    this.ground.receiveShadow = true;
    this.ground.visible = false;

    this.scene.add(this.ambient, this.sun, new THREE.GridHelper(10, 10), this.ground, this.content, this.lightsGroup);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); // the CSS background shows through
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    const canvas = this.renderer.domElement;

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;

    this.transform = new TransformControls(this.camera, canvas);
    this.transform.setMode('translate');
    // Stop orbiting while a gizmo handle is being dragged.
    this.transform.addEventListener('dragging-changed', (e: { value: unknown }) => {
      this.orbit.enabled = !e.value;
    });
    // Keep the properties panel live while dragging.
    this.transform.addEventListener('objectChange', () => this.emit());
    this.scene.add(this.transform.getHelper());

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();

    // Runs outside Angular's zone so rendering at 60fps doesn't trigger change detection.
    this.zone.runOutsideAngular(() => {
      this.renderer.setAnimationLoop(() => {
        this.orbit.update();
        this.renderer.render(this.scene, this.camera);
      });
    });
  }

  dispose() {
    this.renderer?.setAnimationLoop(null);
    this.resizeObserver?.disconnect();
    this.renderer?.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer?.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.transform?.dispose();
    this.orbit?.dispose();
    this.disposeTree(this.content);
    this.disposeTree(this.lightsGroup);
    this.renderer?.dispose();
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------------------
  // Adding, deleting, copying
  // ---------------------------------------------------------------------------

  get isEmpty() {
    return this.objectCount === 0;
  }

  /** Top-level objects in the model. Lights are not counted: they are only a preview. */
  get objectCount() {
    return this.content.children.length;
  }

  /** Bytes of geometry and texture pixels in the model. */
  get memoryBytes(): number {
    const sizes = new Map<object, number>();
    this.content.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const attribute of [...Object.values(mesh.geometry.attributes), mesh.geometry.index]) {
        if (!attribute) continue;
        const array = 'data' in attribute ? attribute.data.array : attribute.array;
        sizes.set(array, array.byteLength);
      }
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const value of Object.values(material)) {
          const texture = value as THREE.Texture | null;
          const image = texture?.isTexture ? (texture.image as { width?: number; height?: number } | null) : null;
          if (image?.width && image.height) sizes.set(image, image.width * image.height * 4);
        }
      }
    });
    return [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0);
  }

  addPrimitive(kind: Primitive, color: string) {
    const geometry = {
      box: () => new THREE.BoxGeometry(1, 1, 1),
      sphere: () => new THREE.SphereGeometry(0.6, 32, 16),
      cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1.2, 32),
      cone: () => new THREE.ConeGeometry(0.6, 1.2, 32),
      torus: () => new THREE.TorusGeometry(0.5, 0.18, 16, 48),
    }[kind]();

    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color }));
    mesh.name = kind;
    mesh.position.set(0, kind === 'torus' ? 0.2 : 0.5, 0);
    this.content.add(mesh);
    this.applyShadows();
    this.select(mesh);
  }

  /** A small glowing ball you can move around. The light is its child, so they travel together. */
  addPointLight(color: string) {
    const handle = new THREE.Mesh(
      new THREE.SphereGeometry(0.12, 16, 12),
      new THREE.MeshBasicMaterial({ color }),
    );
    handle.name = 'Point light';
    handle.position.set(1.5, 2.5, 1.5);

    const light = new THREE.PointLight(color, 40, 0, 2);
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.002;
    handle.add(light);
    handle.userData['light'] = light;

    this.lightsGroup.add(handle);
    this.applyShadows();
    this.select(handle);
  }

  deleteSelected() {
    const obj = this.selected;
    if (!obj) return;
    obj.parent?.remove(obj);
    this.disposeTree(obj);
    this.select(null);
  }

  copy() {
    if (this.selected && !this.isLight(this.selected)) this.clipboard = this.cloneObject(this.selected);
  }

  paste() {
    if (!this.clipboard) return;
    const copy = this.cloneObject(this.clipboard);
    // Nudge it so it doesn't sit exactly on top, and so repeated pastes fan out.
    copy.position.x += 0.5;
    copy.position.z += 0.5;
    this.clipboard.position.copy(copy.position);
    this.content.add(copy);
    this.applyShadows();
    this.select(copy);
  }

  duplicate() {
    this.copy();
    this.paste();
  }

  get hasClipboard() {
    return this.clipboard !== null;
  }

  /** A copy with its own geometry and materials, so editing one doesn't change the other. */
  private cloneObject(source: THREE.Object3D): THREE.Object3D {
    const copy = source.clone(true);
    copy.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry = m.geometry.clone();
      m.material = Array.isArray(m.material) ? m.material.map(x => x.clone()) : m.material.clone();
    });
    return copy;
  }

  clearContent() {
    for (const child of [...this.content.children]) this.disposeTree(child);
    this.content.clear();
    this.select(null);
  }

  // ---------------------------------------------------------------------------
  // Selection and the properties panel
  // ---------------------------------------------------------------------------

  setMode(mode: Mode) {
    this.transform.setMode(mode);
  }

  private select(obj: THREE.Object3D | null) {
    this.selected = obj;
    if (obj) this.transform.attach(obj);
    else this.transform.detach();
    this.emit();
  }

  private emit() {
    this.onSelectionChange(this.info());
  }

  private info(): SelectionInfo | null {
    const o = this.selected;
    if (!o) return null;
    const light = this.lightOf(o);
    const deg = THREE.MathUtils.radToDeg;
    return {
      name: o.name,
      kind: light ? 'light' : 'object',
      position: [round(o.position.x), round(o.position.y), round(o.position.z)],
      rotation: [round(deg(o.rotation.x)), round(deg(o.rotation.y)), round(deg(o.rotation.z))],
      scale: [round(o.scale.x), round(o.scale.y), round(o.scale.z)],
      color: light ? '#' + light.color.getHexString() : this.firstColor(o),
      intensity: light ? light.intensity : null,
    };
  }

  setName(name: string) {
    if (!this.selected) return;
    this.selected.name = name;
    this.emit();
  }

  /** Sets one axis of position, rotation (degrees) or scale. `uniform` scales all axes together. */
  setTransform(group: TransformGroup, axis: 0 | 1 | 2, value: number, uniform = false) {
    const o = this.selected;
    if (!o || !Number.isFinite(value)) return;

    if (group === 'rotation') {
      o.rotation[AXES[axis]] = THREE.MathUtils.degToRad(value);
    } else if (group === 'scale') {
      const v = Math.max(0.001, value); // zero scale would collapse the object
      if (uniform) o.scale.set(v, v, v);
      else o.scale[AXES[axis]] = v;
    } else {
      o.position[AXES[axis]] = value;
    }
    this.emit();
  }

  setColor(hex: string) {
    const o = this.selected;
    if (!o) return;
    const light = this.lightOf(o);
    if (light) {
      light.color.set(hex);
      ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(hex);
    } else {
      o.traverse(c => {
        const mat = (c as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (mat?.color) mat.color.set(hex);
      });
    }
    this.emit();
  }

  setIntensity(value: number) {
    const light = this.selected && this.lightOf(this.selected);
    if (!light) return;
    light.intensity = value;
    this.emit();
  }

  private isLight(o: THREE.Object3D) {
    return !!this.lightOf(o);
  }

  private lightOf(o: THREE.Object3D): THREE.PointLight | undefined {
    return o.userData['light'] as THREE.PointLight | undefined;
  }

  private firstColor(o: THREE.Object3D): string | null {
    let hex: string | null = null;
    o.traverse(c => {
      if (hex) return;
      const m = (c as THREE.Mesh).material;
      const mat = (Array.isArray(m) ? m[0] : m) as THREE.MeshStandardMaterial | undefined;
      if (mat?.color) hex = '#' + mat.color.getHexString();
    });
    return hex;
  }

  // ---------------------------------------------------------------------------
  // Lights (preview only)
  // ---------------------------------------------------------------------------

  setAmbient(on: boolean) {
    this.ambient.visible = on;
  }

  setSun(on: boolean) {
    this.sun.visible = on;
  }

  setShadows(on: boolean) {
    this.shadowsOn = on;
    this.applyShadows();
  }

  /** Switches shadow casting on or off for the sun, point lights and every mesh. */
  private applyShadows() {
    const on = this.shadowsOn;
    this.sun.castShadow = on;
    this.ground.visible = on;
    for (const handle of this.lightsGroup.children) {
      const light = this.lightOf(handle);
      if (light) light.castShadow = on;
    }
    this.content.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = on;
      m.receiveShadow = on;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach(mat => (mat.needsUpdate = true));
    });
  }

  // ---------------------------------------------------------------------------
  // Picking
  // ---------------------------------------------------------------------------

  /** A click (not a drag) selects the top-level object or light under the pointer. */
  private onPointerDown = (e: PointerEvent) => {
    this.downAt = { x: e.clientX, y: e.clientY };
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.downAt) return;
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
    this.downAt = null;
    if (moved > 4) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects([...this.content.children, ...this.lightsGroup.children], true)[0];

    if (!hit) {
      this.select(null);
      return;
    }
    // Climb to the direct child of a group, so a whole loaded model is picked at once.
    let root: THREE.Object3D = hit.object;
    while (root.parent && root.parent !== this.content && root.parent !== this.lightsGroup) root = root.parent;
    this.select(root);
  };

  // ---------------------------------------------------------------------------
  // Load / export (lights and helpers are not included: only `content`)
  // ---------------------------------------------------------------------------

  async loadGlb(data: ArrayBuffer) {
    const gltf = await new GLTFLoader().parseAsync(data, '');
    this.clearContent();
    this.content.add(gltf.scene);
    this.applyShadows();
    this.emit(); // the editor refreshes its object count from this
  }

  async exportGlb(): Promise<ArrayBuffer> {
    return (await new GLTFExporter().parseAsync(this.content, { binary: true })) as ArrayBuffer;
  }

  /** glTF as readable JSON with the binary data embedded. */
  async exportGltf(): Promise<string> {
    return JSON.stringify(await new GLTFExporter().parseAsync(this.content, { binary: false }));
  }

  private disposeTree(root: THREE.Object3D) {
    root.traverse(obj => {
      const mesh = obj as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach(m => m?.dispose());
      (obj as THREE.Light).dispose?.();
    });
  }
}
