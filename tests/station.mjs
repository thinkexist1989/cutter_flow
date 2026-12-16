// Real GLTF/URDF/STL loaders and transforms. No renderer, image decoding or network.
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseDocument } from "htmlparser2";
import * as T from "three";
import { loadModel } from "../media/modelLoader.js";
import { StationMotion } from "../media/motion.js";

// Minimal DOM surface used by URDFLoader.
globalThis.Document = class {};
globalThis.Element = class {
  constructor(node) {
    this.nodeName = node.name;
    this.attrs = node.attribs;
    this.children = node.children.filter(n => n.type === "tag").map(n => new Element(n));
  }
  getAttribute(key) { return this.attrs[key] ?? null; }
  hasAttribute(key) { return key in this.attrs; }
  querySelector(query) {
    const [, target] = query.match(/^child\[link="(.+)"\]$/);
    for (const child of this.children) {
      if (child.nodeName === "child" && child.attrs.link === target) return child;
      const match = child.querySelector(query);
      if (match) return match;
    }
    return null;
  }
};
globalThis.DOMParser = class {
  parseFromString(xml) { return new Element(parseDocument(xml, { xmlMode: true })); }
};
globalThis.self = globalThis;
globalThis.ProgressEvent = class {};
globalThis.createImageBitmap = async () => ({ width: 512, height: 512 });

const dir = "models/station/";
const base = "https://local.invalid/";
const requests = [];
const originalFetch = fetch;
globalThis.fetch = async (req, opts) => {
  const url = req.url ?? req;
  if (/^(blob|data):/.test(url)) return originalFetch(req, opts);
  assert(url.startsWith(base) && !url.includes(".."));
  const name = url.slice(base.length);
  requests.push(name);
  if (name === "missing.glb") return new Response("", { status: 404 });
  return new Response(fs.readFileSync(dir + name));
};

const request = { fileName: "station.urdf", url: base + "station.urdf", stationGlbUrl: base + "station.glb" };
const { model, fallback } = await loadModel(request);
assert(!fallback);
assert.deepEqual(requests, ["station.urdf", "station.glb"]);
assert.equal(model.getObjectByName("part_015").parent, model.links.link_003);
assert.equal(Object.keys(model.visual).length, 28);
assert.equal(Object.keys(model.joints).length, 17);
const materials = new Map();
model.traverse(node => {
  if (node.isMesh) materials.set(node.material.name, node.material);
});
for (const name of ['ER155 enamel', 'EFORT red', 'Motor', 'Base casting', 'Cutter oxide', 'Tooth']) {
  assert(materials.get(name)?.map?.isTexture, name);
  assert(materials.get(name).normalMap?.isTexture, name);
}
assert(materials.get('Guideway').metalness > materials.get('ER155 enamel').metalness);
const warn = console.warn;
console.warn = (message, error) => warn("Expected 404 test:", message, error.message);
const backup = await loadModel({ ...request, stationGlbUrl: base + "missing.glb" });
console.warn = warn;
assert(backup.fallback && requests.some(name => name.endsWith(".stl")));
const ref = backup.model;

function bounds(part) {
  const box = new T.Box3().setFromObject(part, true);
  assert(!box.isEmpty(), part.name);
  return box;
}
function compare(phase, names = Object.keys(model.visual)) {
  let max = 0, worst = "";
  for (const name of names) {
    const a = bounds(model.visual[name]), b = bounds(ref.visual[name]);
    const delta = 1000 * Math.max(a.min.distanceTo(b.min), a.max.distanceTo(b.max));
    assert(delta < 0.1, `${phase} ${name}: ${delta} mm`);
    if (delta > max) { max = delta; worst = name; }
  }
  console.log(phase, names.length, "visuals, max world bounds delta", max.toFixed(6), "mm", worst);
}
for (const robot of [model, ref]) {
  robot.rotation.x = -Math.PI / 2;
  robot.rotateOnWorldAxis(new T.Vector3(0, 0, 1), -Math.PI / 2);
  robot.updateMatrixWorld(true);
}
compare("Home");
testMotion(model);
compare("After automatic cycles and reset");
const q = { link_002_joint: 1.3, link_003_joint: -.3, link_004_joint: .2, joint_6: .12,
  link_007_joint: .5, link_009_joint: .7, link_010_joint: -.18 };
for (const robot of [model, ref]) {
  for (const [name, value] of Object.entries(q)) robot.joints[name].setJointValue(value);
  robot.visual.part_019_visual_3.position.z -= .04;
  robot.visual.part_029_visual_4.position.z += .04;
  robot.updateMatrixWorld(true);
}
compare("Rail, arm and jaws");
for (let i = 1; i <= 9; i++) {
  const name = "tooth_" + i;
  const part = model.getObjectByName("part_0" + (19 + i));
  assert.equal(part.parent, model.visual[name + "_visual"]);
  for (const robot of [model, ref]) {
    const tooth = robot.links[name];
    const before = bounds(tooth).min;
    robot.links.link_010.attach(tooth);
    robot.joints.link_002_joint.setJointValue(1.3 + i * .1);
    robot.updateMatrixWorld(true);
    assert(Math.abs(before.distanceTo(bounds(tooth).min) - .1) < 1e-6, name);
    robot.attach(tooth);
    robot.updateMatrixWorld(true);
  }
}
compare("Grasp and release 9 teeth");
const file = new File([fs.readFileSync(dir + "station.glb")], "station.GLB");
for (const source of [{ file }, { url: request.stationGlbUrl }]) {
  const { model: standalone } = await loadModel({ ...source, fileName: file.name });
  assert.equal(standalone.rotation.x, Math.PI / 2);
  assert.equal(standalone.children.length, 29);
}
console.log("PASS", file.size, "byte station.glb, no STL fetched on main path");

// Advance the very same clock used for rendering, without sleeping or WebGL.
function testMotion(robot) {
  const config = JSON.parse(fs.readFileSync(dir + "station.json"));
  const trajectories = JSON.parse(fs.readFileSync(dir + "trajectories.json"));
  const done = [];
  let telemetry;
  const sim = new StationMotion(robot, config, trajectories, message => {
    if (message.type === "telemetry") telemetry = message;
    else done.push(message);
  });
  let runId = 1;
  const motion = command => sim.handle({ type: "motion", command, runId });
  const step = (index, action, pick = 4, place = pick, speed = 1) => {
    sim.handle({ type: "step", index, runId, speed, step: { action, pick, place, ms: 700 } });
    return performance.now();
  };
  const rail = robot.joints[config.joints.rail];
  const jaw = robot.visual.part_019_visual_3;
  const openZ = jaw.position.z;
  const t = step(0, "approach");
  sim.tick(t + 700);
  const intermediate = rail.angle;
  assert(intermediate > 0 && intermediate < 1.14);
  motion("pause");
  sim.handle({ type: "manual", action: "导轨 +" });
  sim.handle({ type: "jointAngles", angles: { [config.joints.rail]: 2 } });
  sim.tick(t + 10000);
  assert.equal(intermediate, rail.angle);
  assert.equal(done.length, 0);
  motion("resume");
  sim.tick(performance.now() + 80);
  assert(rail.angle > intermediate && rail.angle < 1.14);
  sim.tick(performance.now() + 2000);
  assert.equal(done.length, 1);
  assert.equal(telemetry.railMm, 1140);

  const g = step(1, "grip");
  sim.tick(g + 1810);
  sim.tick(g + 1950);
  const halfZ = jaw.position.z;
  assert(halfZ < openZ && halfZ > openZ - config.gripper.closed);
  motion("pause");
  sim.tick(g + 5000);
  assert.equal(jaw.position.z, halfZ);
  motion("resume");
  sim.tick(performance.now() + 200);
  assert.equal(telemetry.carried, 4);
  motion("stop");
  sim.tick(g + 10000);
  assert.equal(done.length, 1, "no completion sent for cancelled grip");
  assert.equal(robot.links.tooth_4.parent, robot.links.link_010);
  runId++;
  const w = step(0, "wait", 4, 4, 2);
  assert.equal(robot.links.tooth_4.parent, robot.joints.tooth_4_joint);
  assert.equal(jaw.position.z, openZ);
  sim.tick(w + 100);
  motion("pause");
  sim.tick(w + 9000);
  assert.equal(done.length, 1);
  motion("resume");
  sim.tick(performance.now() + 300);
  assert.equal(done.length, 2);
  motion("estop");
  sim.handle({ type: "manual", action: "J1 +" });
  assert.equal(robot.joints[config.joints.j1].angle, 0);
  motion("reset");
  sim.handle({ type: "manual", action: "J1 +" });
  assert(telemetry.jointsDeg[0] > 0);

  runId++;
  done.length = 0;
  const actions = ["approach", "inspectTooth", "grip", "transfer", "inspectSeat", "assemble", "release", "home"];
  for (let pick = 1; pick <= 9; pick++) {
    const place = 10 - pick;
    const tooth = robot.links["tooth_" + pick];
    for (const action of actions) {
      const index = done.length;
      const start = step(index, action, pick, place, 4);
      for (let i = 1; i <= 20 && done.length === index; i++) sim.tick(start + i * 100);
      assert.equal(done.length, index + 1);
      assert.equal(done[index].index, index);
      assert.equal(done[index].runId, runId);
      assert.equal(done[index].error, undefined);
      if (action === "grip") {
        robot.updateMatrixWorld(true);
        const center = node => bounds(node).getCenter(new T.Vector3());
        const jaws = center(jaw).lerp(center(robot.visual.part_029_visual_4), 0.5);
        const offset = jaws.sub(center(tooth));
        assert(Math.hypot(offset.x, offset.y) < 0.01, "tooth centered within 10 mm under jaws");
      }
      if (action === "transfer") {
        assert.equal(tooth.parent, robot.links.link_010);
        assert.equal(telemetry.gripperOpen, false);
        const target = trajectories.teeth[place - 1].waypoints.find(wp => wp.name === "assemble_approach");
        assert(Math.abs(telemetry.railMm - target.rail_mm) < 1e-6);
      }
      if (action === "release") {
        assert.equal(tooth.parent, robot);
        assert.equal(telemetry.gripperOpen, true);
      }
    }
    assert.equal(telemetry.railMm, 0);
    assert(telemetry.jointsDeg.every(deg => Math.abs(deg) < 1e-6));
  }
  assert.equal(done.length, 72);
  motion("stop");
  motion("reset");
  console.log("PASS motion, pause, resume, stop, reset, 72-step pick/place sequence");
}
