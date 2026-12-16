import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import URDFLoader from "urdf-loader";

// The GLB is a complete assembly in its CAD zero pose. URDF supplies the joint
// hierarchy and pivots. Keep URDFVisual nodes so the two jaws can move separately.
function bindStation(robot, assembly) {
  const anchors = new Map();
  for (const [name, visual] of Object.entries(robot.visual)) {
    const tooth = /^tooth_(\d+)_visual$/.exec(name);
    // All nine URDF slots use tooth_1.stl, whereas the GLB has nine separate teeth.
    const part = tooth ? `part_0${19 + Number(tooth[1])}` : /^part_\d+/.exec(name)?.[0];
    if (!part) throw new Error(`未知工位部件 ${name}`);
    anchors.set(part, visual);
    visual.scale.setScalar(1); // GLB is already in metres, unlike the source STL.
  }
  // The J1 housing has no separate visual in the original URDF.
  anchors.set("part_015", robot.links.link_003);

  // glTF +Y up → this station's URDF −Y up. attach() preserves each part's
  // assembled pose, including the 380 mm tooth spacing and any Blender pivots.
  assembly.rotation.x = Math.PI;
  for (const [name, anchor] of anchors) {
    const part = assembly.getObjectByName(name);
    if (!anchor || !part) throw new Error(`工位缺少部件 ${name}`);
    anchor.attach(part);
  }
}

function loadUrdfMesh(path, manager, material, done) {
  if (/\.obj$/i.test(path)) {
    const applyObj = (materials) => {
      const objLoader = new OBJLoader(manager);
      if (materials) {
        materials.preload();
        for (const mat of Object.values(materials.materials)) {
          mat.side = THREE.DoubleSide;
          mat.specular?.setRGB(0.08, 0.08, 0.08);
          mat.shininess = 25;
        }
        objLoader.setMaterials(materials);
      }
      objLoader.load(path, done, undefined, (err) => done(null, err));
    };
    const mtlLoader = new MTLLoader(manager);
    mtlLoader.setResourcePath(THREE.LoaderUtils.extractUrlBase(path));
    mtlLoader.load(path.replace(/\.obj$/i, ".mtl"), applyObj, undefined, () => applyObj(null));
  } else if (/\.gl(b|tf)$/i.test(path)) {
    new GLTFLoader(manager).load(path, ({ scene }) => done(scene), undefined, (err) => done(null, err));
  } else {
    this.defaultMeshLoader(path, manager, material, done);
  }
}

export async function loadModel({ fileName, file, url, workingPath = "", packagesPath = "", stationGlbUrl }, onError) {
  const manager = new THREE.LoadingManager();
  manager.onError = onError;
  const gltf = new GLTFLoader(manager);
  if (/\.glb$/i.test(fileName)) {
    const { scene } = file ? await gltf.parseAsync(await file.arrayBuffer(), "") : await gltf.loadAsync(url);
    scene.rotation.x = Math.PI / 2; // standalone glTF +Y up → viewer +Z up
    return { model: scene };
  }

  const xml = file ? await file.text() : await new THREE.FileLoader(manager).loadAsync(url);
  const urdf = new URDFLoader(manager);
  urdf.workingPath = workingPath || (url ? THREE.LoaderUtils.extractUrlBase(url) : "");
  urdf.packages = packagesPath;
  if (stationGlbUrl) {
    try {
      // Parse the kinematics without fetching any of the individual STL meshes.
      urdf.loadMeshCb = () => {};
      const robot = urdf.parse(xml);
      const { scene } = await gltf.loadAsync(stationGlbUrl);
      bindStation(robot, scene);
      return { model: robot };
    } catch (error) {
      console.warn("工位 GLB 加载失败，改用原始 STL 网格", error);
    }
  }

  // parse() returns before its meshes arrive. Wait even for drag-and-drop and
  // primitive-only robots so framing always sees the final bounding box.
  urdf.loadMeshCb = loadUrdfMesh.bind(urdf);
  const ready = new Promise((resolve) => { manager.onLoad = resolve; });
  manager.itemStart("urdf");
  const model = urdf.parse(xml);
  manager.itemEnd("urdf");
  await ready;
  if (stationGlbUrl && Object.values(model.visual).some((slot) => !slot.children.length)) {
    throw new Error("工位 GLB 与备用 STL 网格均未能完整加载。");
  }
  return { model, fallback: Boolean(stationGlbUrl) };
}
