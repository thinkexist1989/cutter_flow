// Real GLTF/URDF/STL loaders and transforms. No renderer, image decoding or network.
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseDocument } from "htmlparser2";
import * as T from "three";
import { loadModel } from "../media/modelLoader.js";
import { StationMotion } from "../media/motion.js";
import { compilePlan, parsePlan } from "../out/flow.js";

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
  const step = (index, action, pick = 4, place = pick, speed = 1, next) => {
    sim.handle({ type: "step", index, runId, speed, step: { action, pick, place, ms: 700, next } });
    return performance.now();
  };
  const rail = robot.joints[config.joints.rail];
  const jaw = robot.visual.part_019_visual_3;
  const openZ = jaw.position.z;
  const t = step(0, "approach");
  sim.tick(t + 700);
  const intermediate = rail.angle;
  const angle = sim.cutter.angle;
  assert(angle < 0 && telemetry.indexing);
  assert(intermediate > 0 && intermediate < 1.14);
  motion("pause");
  sim.handle({ type: "manual", action: "导轨 +" });
  sim.handle({ type: "jointAngles", angles: { [config.joints.rail]: 2 } });
  sim.tick(t + 10000);
  assert.equal(intermediate, rail.angle);
  assert.equal(angle, sim.cutter.angle);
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
      const next = action === "home" && place > 1 ? { row: 1, place: place - 1 } : undefined;
      const start = step(index, action, pick, place, 4, next);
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
        assert(telemetry.railMm >= 0 && telemetry.railMm <= 2600);
        assert(Math.abs(sim.cutter.angle - sim.cutter.seat({place}).angle) < 1e-6);
      }
      if (action === "release") {
        assert.equal(tooth.parent, sim.cutter.hub);
        assert.equal(sim.cutter.installed.get(`1/${place}`), tooth);
        assert.equal(telemetry.installed, pick);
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
  testCutter(sim);
}

// Independent of the plan and station.json: recover the 51 tongue datums from
// the original CAD mesh. The side face has a 200 mm edge and 24,195 mm² area.
function cadSockets() {
  const pos = ref.visual.part_004_visual_11.children[0].geometry.attributes.position;
  const vertex = i => new T.Vector3().fromBufferAttribute(pos, i);
  const sockets = [];
  for (let i = 0; i < pos.count; i += 3) {
    const triangle = new T.Triangle(vertex(i), vertex(i + 1), vertex(i + 2));
    if (Math.abs(triangle.getArea() - 24195) > 1) continue;
    const pts = [triangle.a, triangle.b, triangle.c];
    const a = pts.findIndex((p, j) => Math.abs(p.distanceTo(pts[(j + 1) % 3]) - 200) < 0.01);
    assert(a >= 0);
    const b = (a + 1) % 3;
    const x = triangle.getNormal(new T.Vector3());
    const y = pts[b].clone().sub(pts[a]).normalize();
    if (y.y < 0) y.negate();
    const z = x.clone().cross(y);
    const base = pts[a].clone().lerp(pts[b], .5).addScaledVector(x, -15).addScaledVector(z, -174);
    sockets.push({ base: base.multiplyScalar(.001), z });
  }
  assert.equal(sockets.length, 51);
  return sockets;
}

function testCutter(sim) {
  const { robot, cutter } = sim;
  const head = robot.visual.part_004_visual_11;
  const support = robot.visual.part_001_visual_12;
  const fixed = support.matrixWorld.clone();
  const plan = parsePlan(JSON.parse(fs.readFileSync("examples/full.cutterflow.json")));
  const steps = compilePlan(plan);
  const base = tooth => new T.Vector3(-5.3245, -1.375, 3.756317).applyMatrix4(tooth.matrixWorld);
  const remaining = cadSockets();
  const runId = 100;
  const command = command => sim.handle({ type: "motion", command, runId });
  let completed = 0, previous, beforeRelease, error = 0;
  sim.post = msg => {
    if (msg.type !== "stepDone") return;
    assert.equal(msg.error, undefined);
    assert.equal(msg.index, completed++);
  };
  for (const [index, step] of steps.entries()) {
    const { row, place, action } = step;
    sim.handle({ type: "step", runId, step, index, speed: 4 });
    const tooth = sim.rack.get(step.pick).tooth;
    let now = performance.now();
    if (step.refill) {
      assert([...sim.rack.values()].every(slot => slot.tooth.parent === slot.parent));
      assert.equal(cutter.installed.size, index / plan.routine.length);
    }
    if (action === "home" && row === 1 && place === 5) {
      sim.tick(now + 510);
      sim.tick(now + 610);
      assert(sim.job.phase.indexing);
      command("pause");
      const stopped = cutter.angle;
      sim.tick(now + 9000);
      assert.equal(stopped, cutter.angle);
      assert.equal(completed, index);
      command("resume");
      now = performance.now();
    }
    for (let i = 1; i <= 30 && completed === index; i++) sim.tick(now + 100 * i);
    assert.equal(completed, index + 1);
    robot.updateMatrixWorld(true);
    assert(support.matrixWorld.equals(fixed), "spindle support must not turn");
    if (action === "transfer") {
      assert(Math.abs(T.MathUtils.radToDeg(sim.arm[5].angle)) < 230, "limit J6 return travel");
    }
    if (action === "assemble") {
      assert.equal(tooth.parent, sim.gripper);
      beforeRelease = base(tooth);
      if (place > 1) {
        const turn = T.MathUtils.radToDeg(previous - cutter.angle);
        assert(turn > 6 && turn < 19, `unexpected jump at ${row}/${place}: ${turn}°`);
      }
      previous = cutter.angle;
      assert(Math.abs(T.MathUtils.radToDeg(sim.arm[4].angle)) > 35, "wrist should remain bent");
    }
    if (action === "release") {
      error = Math.max(error, beforeRelease.distanceTo(base(tooth)));
      assert(error < .00015, "release must not snap the tooth onto its seat");
      assert.equal(cutter.installed.get(`${row}/${place}`), tooth);
      const local = head.matrixWorld.clone().invert().multiply(tooth.matrixWorld);
      const origin = base(tooth).applyMatrix4(head.matrixWorld.clone().invert());
      const match = remaining.findIndex(s => s.base.distanceTo(origin) < .00001);
      assert(match >= 0, `missing or duplicate CAD seat ${row}/${place}`);
      const [socket] = remaining.splice(match, 1);
      assert(socket.z.angleTo(new T.Vector3(0, -1, 0).transformDirection(local)) < .00001);
    }
  }
  assert.equal(completed, 408);
  assert.equal(remaining.length, 0);
  assert.equal(new Set(cutter.installed.values()).size, 51);
  for (const [key, tooth] of cutter.installed) {
    assert.equal(tooth.parent, cutter.hub);
    const [row, place] = key.split("/").map(Number);
    const mount = cutter.seat({row, place}).mount;
    assert(tooth.matrix.elements.every((v, i) => Math.abs(v - mount.elements[i]) < 1e-8));
  }
  command("stop");
  command("reset");
  assert.equal(cutter.angle, 0);
  assert.equal(cutter.installed.size, 0);
  assert.equal(cutter.hub.children.length, 1);
  assert([...sim.rack.values()].every(s => s.tooth === s.original && s.tooth.parent === s.parent));
  sim.handle({ type: "step", runId, index: 0, speed: 1, step: { action: "approach", row: 4, place: 2, pick: 1 } });
  sim.tick(performance.now() + 400);
  command("estop");
  const stopped = cutter.angle;
  sim.tick(performance.now() + 10000);
  assert(stopped !== 0 && stopped === cutter.angle);
  command("reset");
  console.log("PASS 408 steps, 51 unique CAD seats, max release delta", (error * 1000).toFixed(4), "mm");
}
