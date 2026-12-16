import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { createVessels } from "./vessels.js";
import { createOcean } from "./ocean.js";
import { createDeck } from "./deck.js";

const focus = new THREE.Vector3(4.97, 3.45, 1.97);
const sunDirection = new THREE.Vector3(-.27, .62, .74).normalize();
const framingScale = aspect => Math.max(1, 1.29 / aspect);

// Three r167 shares one depth material across opaque meshes. It must not hold
// a colour bitmap that the viewer closes when replacing a loaded GLB.
function opaqueShadow(renderer, object, camera, lightCamera, geometry, depth) {
  if (!depth.alphaTest) depth.map = null;
}

export function createMarineScene({ scene, renderer, camera, controls, grid }) {
  const toggle = document.getElementById("marineToggle");
  const views = document.createElement("button");
  views.className = "capsule-btn";
  views.hidden = true;
  toggle.before(views);

  const skyBlue = new THREE.Color(0xb6d8ef);
  const studio = scene.background;
  const haze = new THREE.FogExp2(0xb7cedd, .0039);
  let sky = skyBlue;
  let seascape, ocean, tug;
  let overview = false;
  let useMarine = true;

  // Point the HDR panorama's zenith along the CAD model's vertical axis.
  scene.backgroundRotation.set(Math.PI / 2, 0, 2.59);
  scene.environmentRotation.copy(scene.backgroundRotation);
  scene.backgroundIntensity = 1.42;
  scene.environmentIntensity = .53;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .96;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  new RGBELoader().load(new URL("./kloofendal_2k.hdr", import.meta.url).href, hdr => {
    // The direct sun is supplied by the shadow-casting light below.
    const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
    const limit = toHalfFloat(12);
    const data = hdr.image.data;
    for (let i = 0; i < data.length; i++) if (data[i] > limit) data[i] = limit;
    // Apply marine haze at the horizon and a cooler white balance near sea level.
    const { width, height } = hdr.image;
    const air = [.42, .61, .78];
    for (let row = Math.floor(height * .34); row < height * .60; row++) {
      const h = .5 - row / height;
      const blend = THREE.MathUtils.smoothstep(h, 0, .032);
      for (let i = row * width * 4; i < (row + 1) * width * 4; i += 4) {
        for (let c = 0; c < 3; c++) {
          const light = fromHalfFloat(data[i + c]) * (1 + (c-1) * .46 * (1 - h/.16));
          data[i + c] = toHalfFloat(THREE.MathUtils.lerp(air[c], light, blend));
        }
      }
    }
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = sky = hdr;
    if (seascape?.visible) scene.background = hdr;
  }, undefined, () => console.warn("天空贴图不可用，使用基础日光"));

  const sun = new THREE.DirectionalLight(0xffefd8, 3.25);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.min(2048, renderer.capabilities.maxTextureSize));
  sun.shadow.bias = -.00015;
  const fill = new THREE.HemisphereLight(0xd3eaff, 0x849da6, 1.16);
  fill.position.set(0, 0, 1);
  scene.add(sun, sun.target, fill);

  function aimLight(center, span) {
    sun.target.position.copy(center);
    sun.position.copy(center).addScaledVector(sunDirection, 3 * span);
    Object.assign(sun.shadow.camera, {
      left: -span, right: span, bottom: -span, top: span, near: 1, far: span * 6
    });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = span * .001;
  }
  aimLight(focus, 8);

  function setup() {
    seascape = createVessels();
    seascape.name = "Dredging site";
    tug = seascape.getObjectByName("Tug");
    seascape.add(createDeck());
    seascape.traverse(child => {
      if (child.isMesh) child.castShadow = child.receiveShadow = true;
    });
    ocean = createOcean(sunDirection);
    seascape.add(ocean);
    scene.add(seascape);
  }

  function display(enabled) {
    if (seascape) seascape.visible = enabled;
    scene.background = enabled ? sky : studio;
    scene.fog = enabled ? haze : null;
    grid.visible = !enabled;
    renderer.shadowMap.enabled = enabled;
    toggle.classList.toggle("active", enabled);
    toggle.setAttribute("aria-pressed", String(enabled));
    views.hidden = !enabled;
  }

  function frame(wide) {
    overview = wide;
    views.textContent = wide ? "返回工位" : "全船视角";
    camera.fov = 45;
    camera.near = .036;
    camera.far = 1800;
    camera.updateProjectionMatrix();
    controls.target.copy(wide ? new THREE.Vector3(-33, 0, 4.8) : focus);
    aimLight(controls.target, wide ? 49 : 8);
    // Look down the rack from the open deck so the ladder does not mask the clamp.
    const offset = wide ? new THREE.Vector3(60, 79, 32) : new THREE.Vector3(4.48, 5.45, 3.88);
    offset.multiplyScalar(framingScale(camera.aspect));
    camera.position.copy(controls.target).add(offset);
    controls.update();
    controls.saveState();
  }

  views.addEventListener("click", () => frame(!overview));
  toggle.addEventListener("click", () => {
    useMarine = !useMarine;
    if (overview) frame(false);
    display(useMarine);
  });

  return {
    frameStation(model) {
      if (!seascape) setup();
      model.traverse(child => {
        if (!child.isMesh) return;
        child.castShadow = child.receiveShadow = true;
        child.onBeforeShadow = opaqueShadow;
      });
      toggle.hidden = false;
      display(useMarine);
      frame(false);
    },
    disable() {
      toggle.hidden = true;
      display(false);
      camera.fov = 60;
      aimLight(new THREE.Vector3(), 8);
    },
    resize(previousAspect) {
      if (toggle.hidden) return;
      const ratio = framingScale(camera.aspect) / framingScale(previousAspect);
      camera.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
    },
    update() {
      if (!seascape?.visible) return;
      const t = performance.now() * .001;
      ocean.material.uniforms.time.value = t;
      tug.position.z = ocean.position.z + Math.sin(t * 1.23) * .066;
      tug.rotation.x = .009 * Math.sin(t * 1.2);
      tug.rotation.y = .006 * Math.cos(t * .9);
    }
  };
}
