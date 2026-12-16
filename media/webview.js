import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ViewportGizmo } from "three-viewport-gizmo";
import { loadModel } from "./modelLoader.js";
import { createMarineScene } from "./marine.js";
import { StationMotion } from "./motion.js";

// The camera, orbit controls and gizmo all use the station's Z-up convention.
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const vscode = acquireVsCodeApi();

const viewerElement = document.getElementById("viewer");
const openButton = document.getElementById("openButton");
const stationButton = document.getElementById("stationButton");
const statusElement = document.getElementById("status");
const dropOverlayElement = document.createElement("div");
dropOverlayElement.className = "drop-overlay";
dropOverlayElement.textContent = "将 GLB 或 URDF 拖放到此处";
viewerElement.appendChild(dropOverlayElement);

const capsuleToolbar = document.createElement("div");
capsuleToolbar.className = "capsule-toolbar";
viewerElement.appendChild(capsuleToolbar);

const axesBtn = document.createElement("button");
axesBtn.className = "capsule-btn";
axesBtn.id = "axesButton";
axesBtn.textContent = "坐标轴";
capsuleToolbar.appendChild(axesBtn);

const marineToggle = document.createElement("button");
marineToggle.className = "capsule-btn";
marineToggle.id = "marineToggle";
marineToggle.textContent = "海上场景";
marineToggle.hidden = true;
capsuleToolbar.appendChild(marineToggle);

const scene = new THREE.Scene();
scene.background = new THREE.Color("#10141a");

const camera = new THREE.PerspectiveCamera(
  60,
  Math.max(viewerElement.clientWidth, 1) / Math.max(viewerElement.clientHeight, 1),
  0.1,
  1000
);
camera.position.set(3, -3, 2);
camera.up.set(0, 0, 1);

function createRenderer() {
  try {
    return new THREE.WebGLRenderer({ antialias: true });
  } catch (error) {
    const message = "无法启动 WebGL 2，请检查 VS Code 硬件加速与显卡驱动";
    setStatus(message);
    vscode.postMessage({ type: "modelState", state: "error", fileName: "", message });
    throw error;
  }
}

const renderer = createRenderer();
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(Math.max(viewerElement.clientWidth, 1), Math.max(viewerElement.clientHeight, 1));
viewerElement.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0, 0.5);
controls.update();

const grid = new THREE.GridHelper(20, 20, 0x3f3f46, 0x2a2a30);
grid.rotation.x = Math.PI / 2;
scene.add(grid);
const marine = createMarineScene({ scene, renderer, camera, controls, grid });

const gizmo = new ViewportGizmo(camera, renderer, {
  container: viewerElement,
  placement: "bottom-left",
  size: 100
});
gizmo.attachControls(controls);

let currentModel = null;
let currentUrdfRobot = null;
let dragDepth = 0;
let loadToken = 0;
let axesVisible = false;
const originalMaterialProps = new Map();
let jointAxesHelpers = [];
let motion = null;
let loading = false;

openButton.addEventListener("click", () => vscode.postMessage({ type: "requestOpenModel" }));
stationButton.addEventListener("click", () => vscode.postMessage({ type: "requestLoadStation" }));

function updateModelButtons() {
  openButton.disabled = stationButton.disabled = !!motion?.busy;
  if (motion?.busy) clearDrop();
}

axesBtn.setAttribute("aria-pressed", "false");
axesBtn.addEventListener("click", () => {
  axesVisible = !axesVisible;
  axesBtn.classList.toggle("active", axesVisible);
  axesBtn.setAttribute("aria-pressed", String(axesVisible));
  updateAxesMode();
});

function clearDrop() {
  dragDepth = 0;
  viewerElement.classList.remove("drag-active");
}

viewerElement.addEventListener("dragenter", event => {
  event.preventDefault();
  if (motion?.busy) return;
  dragDepth++;
  viewerElement.classList.add("drag-active");
});

viewerElement.addEventListener("dragover", event => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = motion?.busy ? "none" : "copy";
});

viewerElement.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) clearDrop();
});

viewerElement.addEventListener("drop", event => {
  event.preventDefault();
  clearDrop();
  if (motion?.busy) return;
  const file = getFirstModelFile(event.dataTransfer?.files);
  if (file) void openModel({ fileName: file.name, file });
  else setStatus("请选择 GLB 或 URDF 文件");
});

window.addEventListener("dragover", event => event.preventDefault());
window.addEventListener("drop", event => event.preventDefault());
window.addEventListener("resize", resize);
new ResizeObserver(resize).observe(viewerElement);

window.addEventListener("message", ({ data: message }) => {
  if (message.type === "loadModelUrl") {
    if (!motion?.busy) void openModel(message);
  } else if (motion) {
    motion.handle(message);
    if (message.type === "step" || message.type === "motion") updateModelButtons();
  } else if (message.type === "step") {
    const { runId, index } = message;
    vscode.postMessage({ type: "stepDone", runId, index, error: "请先加载装配工位" });
  } else if (!loading && currentUrdfRobot && message.type === "jointAngles") {
    // External URDF previews can receive joint data, but have no assembly cycle.
    for (const [name, value] of Object.entries(message.angles)) {
      if (Number.isFinite(value)) currentUrdfRobot.joints[name]?.setJointValue?.(value);
    }
  }
});

vscode.postMessage({ type: "viewerReady" });
animate();

function animate() {
  requestAnimationFrame(animate);
  motion?.tick();
  marine.update();
  controls.update();
  renderer.render(scene, camera);

  gizmo.render();
}

function resize() {
  const width = Math.max(viewerElement.clientWidth, 1);
  const height = Math.max(viewerElement.clientHeight, 1);
  const previousAspect = camera.aspect;
  camera.aspect = width / height;
  marine.resize(previousAspect);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
  gizmo.update();
}

async function openModel(request) {
  const { fileName, file, stationGlbUrl } = request;
  const token = ++loadToken;
  const report = (state, message) => vscode.postMessage({ type: "modelState", state, fileName, message });
  motion = null;
  loading = true;
  report("loading");
  setStatus(`正在加载 ${stationGlbUrl ? "装配工位" : fileName}…`);
  let loaded;
  try {
    loaded = await loadModel(request, resource => console.warn("[CutterFlow] 无法读取资源", resource));
    const { model, fallback } = loaded;
    if (token !== loadToken) {
      disposeObject(model);
      return;
    }
    if (model.isURDFRobot) applyStationViewFrame(model);
    const nextMotion = stationGlbUrl
      ? new StationMotion(model, request.stationConfig, request.trajectories, message => vscode.postMessage(message))
      : null;
    applyLoadedModel(model, request);
    motion = nextMotion;
    setStatus("");
    report(motion ? "station" : "file", fallback ? "已加载备用 STL 网格" : undefined);
    motion?.report(true);
  } catch (error) {
    if (token !== loadToken) return;
    if (loaded && currentModel !== loaded.model) disposeObject(loaded.model);
    const reason = file && /\.urdf$/i.test(fileName)
      ? "请使用打开模型按钮加载包含外部网格的 URDF"
      : error instanceof Error ? error.message : String(error);
    const message = `加载失败 · ${reason}`;
    setStatus(message);
    report("error", message);
    console.error("[CutterFlow] 加载失败", error);
  } finally {
    if (token === loadToken) {
      loading = false;
      updateModelButtons();
    }
  }
}

// 工位 URDF：导轨沿 +Z，地面法向为 −Y。绕 X −90° 后地面落到 XY。
// 再绕世界 Z 顺时针 90°（从上往下看），修正打开时工位左右反了的朝向。
function applyStationViewFrame(robot) {
  robot.rotation.x = -Math.PI / 2;
  robot.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
}

function applyLoadedModel(model, request) {
  if (currentModel) {
    scene.remove(currentModel);
    disposeObject(currentModel);
  }
  jointAxesHelpers = [];
  originalMaterialProps.clear();
  currentModel = model;
  currentUrdfRobot = model.isURDFRobot ? model : null;

  scene.add(currentModel);
  if (request.stationGlbUrl) {
    marine.frameStation(currentModel);
  } else {
    marine.disable();
    frameObject(currentModel);
  }
  updateAxesMode();
}

function getFirstModelFile(fileList) {
  if (!fileList || fileList.length === 0) {
    return null;
  }

  for (const file of fileList) {
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith(".urdf") || lowerName.endsWith(".glb")) return file;
  }

  return null;
}

function frameObject(object3d) {
  const box = new THREE.Box3().setFromObject(object3d);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  object3d.position.sub(center);

  const radius = Math.max(size.length() * 0.5, 0.01);
  const fov = THREE.MathUtils.degToRad(camera.fov / 2);
  const halfAngle = Math.atan(Math.tan(fov) * Math.min(1, camera.aspect));
  const distance = radius * 1.08 / Math.sin(halfAngle);
  camera.near = distance / 1000;
  camera.far = Math.max(100, distance * 20);
  camera.updateProjectionMatrix();

  camera.position.set(1, -1, 0.7).setLength(distance);
  controls.target.set(0, 0, 0);
  controls.update();
}

function disposeObject(root) {
  // GLB primitives often share both materials and packed PBR textures.
  const resources = new Set();
  root.traverse((child) => {
    if (child.geometry) resources.add(child.geometry);
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of materials) {
      if (!material || resources.has(material)) continue;
      resources.add(material);
      for (const value of Object.values(material)) {
        if (value?.isTexture && value !== scene.environment) resources.add(value);
      }
    }
  });
  for (const resource of resources) {
    if (resource.isTexture) resource.image?.close?.();
    resource.dispose();
  }
}

function setStatus(text) {
  statusElement.textContent = text;
  statusElement.hidden = !text;
}

function updateAxesMode() {
  for (const helper of jointAxesHelpers) {
    helper.parent?.remove(helper);
    helper.geometry?.dispose();
    helper.material?.dispose();
  }
  jointAxesHelpers = [];

  if (!currentModel) return;

  if (axesVisible) {
    currentModel.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat || originalMaterialProps.has(mat.uuid)) return;
        originalMaterialProps.set(mat.uuid, {
          transparent: mat.transparent,
          opacity: mat.opacity,
          depthWrite: mat.depthWrite
        });
        mat.transparent = true;
        mat.opacity = 0.35;
        mat.depthWrite = false;
        mat.needsUpdate = true;
      });
    });

    if (currentUrdfRobot?.joints) {
      for (const joint of Object.values(currentUrdfRobot.joints)) {
        const helper = new THREE.AxesHelper(0.12);
        helper.renderOrder = 999;
        joint.add(helper);
        jointAxesHelpers.push(helper);
      }
    } else {
      const size = new THREE.Box3().setFromObject(currentModel).getSize(new THREE.Vector3());
      const helper = new THREE.AxesHelper(size.length() * 0.35);
      currentModel.attach(helper);
      jointAxesHelpers.push(helper);
    }
  } else {
    currentModel.traverse((child) => {
      if (!child.isMesh) return;
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((mat) => {
        if (!mat) return;
        const orig = originalMaterialProps.get(mat.uuid);
        if (!orig) return;
        mat.transparent = orig.transparent;
        mat.opacity = orig.opacity;
        mat.depthWrite = orig.depthWrite;
        mat.needsUpdate = true;
      });
    });
    originalMaterialProps.clear();
  }
}
