import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Metres, +X toward the bow. The floating vessels have their origin on the waterline.
const NAVY = 0x194677, DECK = 0x377c77, RED = 0xb23e2e, WHITE = 0xeeeede;
const GOLD = 0xf4b522, STEEL = 0x536878, GLASS = 0x163547, RUBBER = 0x222429;
const ORANGE = 0xf35318, SIDES = [-1, 1];
const vector = (a) => new THREE.Vector3(...a);

// Build up the hull from horizontal sections. Each station describes X and half beam.
function outline(stations, z, scale = 1) {
  const side = stations.map(([x, y]) => [x, -y * scale, z]);
  return side.concat(side.slice().reverse().map(([x, y]) => [x, -y, z]));
}

export function vessel(name, build) {
  // Keep glass and rubber distinct, but batch all paint colours together.
  const batches = new Map();
  function add(color, geometry) {
    const surface = color === GLASS ? "glass" : color === RUBBER ? "rubber" : "paint";
    const colors = new THREE.BufferAttribute(new Float32Array(3 * geometry.attributes.position.count), 3);
    const tint = new THREE.Color(color);
    for (let i = 0; i < colors.count; i++) colors.setXYZ(i, tint.r, tint.g, tint.b);
    geometry.setAttribute("color", colors);
    geometry.deleteAttribute("uv");
    if (!batches.has(surface)) batches.set(surface, []);
    batches.get(surface).push(geometry);
  }

  function box(color, x, y, z, length, width, height) {
    add(color, new THREE.BoxGeometry(length, width, height).translate(x, y, z));
  }

  function tube(color, r, a, b, endRadius = r) {
    const d = vector(b).sub(vector(a));
    const mid = vector(a).addScaledVector(d, 0.5);
    const cylinder = new THREE.CylinderGeometry(endRadius, r, d.length(), r < 0.1 ? 6 : 12);
    cylinder.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    add(color, cylinder.translate(mid.x, mid.y, mid.z));
  }

  function ring(color, x, y, z, radius, thickness) {
    add(color, new THREE.TorusGeometry(radius, thickness, 7, 20).rotateX(Math.PI / 2).translate(x, y, z));
  }

  function faces(color, points, indices) {
    const geometry = new THREE.BufferGeometry().setFromPoints(points.map(vector)).setIndex(indices);
    geometry.computeVertexNormals();
    add(color, geometry);
  }

  function hull(stations, sections, deckColor) {
    let lower;
    for (const [z, scale, color] of sections) {
      const upper = outline(stations, z, scale);
      if (lower) {
        const points = [], indices = [];
        for (let i = 0; i < upper.length; i++) {
          const j = (i + 1) % upper.length, k = points.length;
          points.push(lower[i], lower[j], upper[j], upper[i]);
          indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
        }
        faces(color, points, indices);
      }
      lower = upper;
    }
    const triangles = [];
    for (let i = 2; i < lower.length; i++) triangles.push(0, i - 1, i);
    faces(deckColor, lower, triangles);
  }

  function railing(color, path, height = 1) {
    const lift = (p, h) => [p[0], p[1], p[2] + h];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      for (const h of [height / 2, height]) tube(color, 0.038, lift(a, h), lift(b, h));
      const count = Math.ceil(vector(a).distanceTo(vector(b)) / 2);
      for (let j = 0; j < count; j++) {
        const p = vector(a).lerp(vector(b), j / count).toArray();
        tube(color, 0.043, p, lift(p, height));
      }
    }
    const end = path[path.length - 1];
    tube(color, 0.043, end, lift(end, height));
  }

  // Chamfered pilothouse with canted wrap-around glazing and a projecting sun visor.
  function bridge(x, z, length, width) {
    const a = length / 2, b = width / 2;
    const footprint = (d) => [[x - a - d, b - 1], [x - a + 1, b + d], [x + a - 1, b + d], [x + a + d, b - 1]];
    hull(footprint(0), [[z, 1], [z + 0.92, 1, WHITE], [z + 2.4, 1.09, GLASS]], WHITE);
    hull(footprint(0.54), [[z + 2.4, 1], [z + 2.62, 1, WHITE]], STEEL);
    const sill = outline(footprint(0), z + 0.92);
    const top = outline(footprint(0), z + 2.4, 1.09);
    for (let i = 0; i < top.length; i++) {
      const j = (i + 1) % top.length;
      const panes = Math.ceil(vector(top[i]).distanceTo(vector(top[j])) / 1.4);
      for (let n = 0; n < panes; n++) {
        const post = (line) => vector(line[i]).lerp(vector(line[j]), n / panes).toArray();
        tube(WHITE, 0.067, post(sill), post(top));
      }
    }
    const roof = z + 2.62;
    tube(WHITE, 0.22, [x, 0, roof], [x, 0, roof + 5], 0.07);
    for (const s of SIDES) {
      tube(WHITE, 0.055, [x, s * 1.3, roof], [x, 0, roof + 3]);
      tube(STEEL, 0.035, [x - 1, s * b * 0.7, roof], [x - 1, s * b * 0.7, roof + 3.5]);
      box(s > 0 ? RED : 0x21815c, x, s * (b + 0.32), roof + 0.15, 0.5, 0.25, 0.3);
    }
    box(WHITE, x, 0, roof + 3, 0.22, 3, 0.14);
    box(WHITE, x + 0.52, 0, roof + 1.92, 1.2, 0.44, 0.14);
    box(WHITE, x + 1, 0, roof + 2.2, 0.3, 2.4, 0.45);
  }

  function bitts(x, y, z) {
    box(STEEL, x, y, z + 0.07, 1.25, 0.55, 0.14);
    for (const s of SIDES) {
      const u = x + s * 0.34;
      tube(RUBBER, 0.17, [u, y, z], [u, y, z + 0.62]);
      tube(GOLD, 0.23, [u, y, z + 0.62], [u, y, z + 0.72]);
    }
  }

  build({ box, tube, ring, railing, hull, bridge, bitts, add });
  const group = new THREE.Group();
  group.name = name;
  for (const [surface, parts] of batches) {
    const [roughness, metalness] = { paint: [0.59, 0.26], glass: [0.16, 0.54], rubber: [0.92, 0] }[surface];
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness });
    const mesh = new THREE.Mesh(mergeGeometries(parts), material);
    mesh.name = name + "-" + surface;
    group.add(mesh);
  }
  return group;
}

function tug({ box, tube, ring, railing, hull, bridge, bitts }) {
  const stations = [[-11.7, 2.4], [-11.2, 3.7], [-10, 4.6], [-8, 5], [6, 5],
    [8, 4.8], [9.6, 4.2], [10.9, 3.3], [11.8, 1.7]];
  hull(stations, [[-2.8, 0.65], [0.42, 0.94, RED], [1.78, 1, NAVY], [1.98, 1, RUBBER]], DECK);
  const lip = outline(stations, 2.34);
  for (let i = 0; i < lip.length; i++) {
    const a = lip[i], b = lip[(i + 1) % lip.length];
    const lift = ([x, y, z]) => [x, y, z + 0.36 + Math.max(0, x - 6) * 0.09];
    const bow = Math.min(a[0], b[0]) >= 6;
    tube(bow ? RUBBER : NAVY, 0.41, a, b);
    if (bow) tube(WHITE, 0.073, a, lift(a));
    tube(WHITE, 0.093, lift(a), lift(b));
  }
  box(WHITE, -0.2, 0, 3.31, 9, 6.2, 2.66);
  box(NAVY, -0.2, 0, 2.21, 9.1, 6.3, 0.44);
  box(WHITE, -0.2, 0, 4.72, 9.6, 7.6, 0.21);
  bridge(1, 4.82, 5.1, 5.25);
  for (const s of SIDES) {
    for (const x of [-8, -5, -2, 1, 4]) {
      ring(RUBBER, x, s * 5.13, 1.41, 0.57, 0.235);
      tube(STEEL, 0.04, [x, s * 5.13, 1.98], [x, s * 5.24, 2.54]);
    }
    railing(GOLD, [[-4.8, 3.66 * s, 4.82], [4.46, 3.66 * s, 4.82], [4.46, 0, 4.82]]);
    for (const x of [-2.8, -1.2, 0.4, 2, 3.6]) box(GLASS, x, 3.11 * s, 3.72, 0.93, 0.045, 0.76);
    box(STEEL, -3.97, 3.1 * s, 3.05, 0.88, 0.08, 2.12);
    box(WHITE, -3.97, 3.15 * s, 3.05, 0.76, 0.1, 2.05);
    tube(GLASS, 0.2, [-3.97, 3.16 * s, 3.6], [-3.97, 3.24 * s, 3.6]);
    box(GLASS, 4.3, 1.74 * s, 3.72, 0.055, 1.44, 0.76);
    box(GOLD, 9.86, 0.44 * s, 2.72, 0.54, 0.36, 1.48);
    ring(ORANGE, 0.3, 3.76 * s, 5.34, 0.34, 0.105);
    for (const t of SIDES) box(WHITE, 0.3 + t * 0.34, 3.76 * s, 5.34, 0.22, 0.23, 0.12);
    const y = 2.06 * s;
    tube(NAVY, 0.65, [-2.8, y, 4.81], [-3.78, y, 7.18], 0.54);
    tube(ORANGE, 0.54, [-3.78, y, 7.18], [-3.95, y, 7.59], 0.52);
    tube(RUBBER, 0.52, [-3.95, y, 7.59], [-4.18, y, 8.15], 0.49);
    bitts(7, 3.5 * s, 1.98);
    bitts(-9, 3.5 * s, 1.98);
    box(GOLD, 6.8, s * 1.28, 2.67, 1.48, 0.17, 1.38);
    tube(GOLD, 0.99, [6.8, s * 1.12, 2.99], [6.8, s * 0.96, 2.99]);
  }
  box(GOLD, 9.86, 0, 3.56, 0.66, 1.58, 0.24);
  tube(STEEL, 0.84, [6.8, -1.3, 2.99], [6.8, 1.3, 2.99]);
  box(GOLD, -6.7, 0, 2.55, 0.78, 0.78, 1.14);
  box(GOLD, -6.7, 0, 3.21, 0.83, 2.8, 0.34);
}

function dredger({ box, tube, railing, hull, bridge, bitts, add }) {
  // Match the cut section of part_001 at X = -21, including the chine and deck height.
  const deck = 6.925;
  hull([[-80, 5], [-77, 7.5], [-21, 7.5]],
    [[-5.269, 0.01], [-3.837, 0.777, RED], [-1.25, 0.877, RED], [1.925, 1, NAVY], [deck, 1, NAVY]], DECK);
  for (const s of SIDES) {
    const y = 7.31 * s;
    // The bow's chine is sloped, so follow its section down to the waterline.
    const stripe = new THREE.BoxGeometry(15, .045, 2.7);
    stripe.rotateX(-s * .282).translate(-13.5, s * 6.23, -2.54);
    add(RED, stripe);
    railing(WHITE, [[-76, y, deck], [-12.4, y, deck]]);
    // Scuppers, rubbing strake and an enclosed rescue boat on davits.
    box(NAVY, -44, s*7.5, 5.98, 65, .18, .24);
    for (let i = 0; i < 21; i++) {
      box(RUBBER, -74+i*3, s*7.52, 6.42, .62, .07, .19);
    }
    for (const x of [-50.5, -46.5]) {
      tube(WHITE, .14, [x, s*5, deck], [x, s*5.65, deck+3.5]);
      tube(WHITE, .14, [x, s*5.65, deck+3.5], [x, s*7.3, deck+3.5]);
      tube(RUBBER, .04, [x, s*7.15, deck+3.5], [x, s*7.15, deck+1.8]);
    }
    for (const [end, length, r] of [[-52, 1.5, .53], [-50.5, 4, 1.03], [-46.5, 1.5, .13]]) {
      tube(ORANGE, end === -52 ? r : 1.03, [end, s*7.15, deck+1.45],
        [end+length, s*7.15, deck+1.45], end === -52 ? 1.03 : r);
    }
    box(ORANGE, -49, s*7.15, deck+2.3, 2.8, 1.48, .81);
    box(GLASS, -49, s*7.9, deck+2.4, 2.48, .06, .38);
    for (const x of [-14.4, -17.3]) {
      box(NAVY, x, s*3.2, deck+.42, 2.36, 3, .84);
      tube(STEEL, .79, [x, s*2.02, deck+1.22], [x, s*4.38, deck+1.22]);
      for (const flange of [2.14, 4.15]) {
        tube(GOLD, 1.06, [x, s*flange, deck+1.22], [x, s*(flange+.12), deck+1.22]);
      }
    }
    for (const x of [-73, -52, -25, -17]) bitts(x, s * 6.68, deck);
    for (const x of [-72, -60, -49, -38, -27]) {
      box(RUBBER, x, 7.51 * s, 2.92, 0.58, 0.4, 5.2);
    }
    // Split spud wells aft of the working deck.
    tube(STEEL, 0.62, [-68, 4.6 * s, -5.8], [-68, 4.6 * s, 23]);
    tube(GOLD, 1.05, [-68, 4.6 * s, deck], [-68, 4.6 * s, 14]);
    tube(RED, 0.64, [-68, 4.6 * s, 22.4], [-68, 4.6 * s, 23.1]);
    for (const t of SIDES) tube(GOLD, 0.28, [-68 + t * 3.6, 4.6 * s, deck], [-68, 4.6 * s, 13]);
    // Hydraulic deck cranes: slewing pedestals, angled booms and hanging falls.
    const x = s === 1 ? -22 : -55, craneY = y * 0.74;
    const tip = x + 11 * s;
    tube(GOLD, 1.27, [x, craneY, deck], [x, craneY, 13.9], 1.04);
    tube(STEEL, 1.33, [x, craneY, 12.6], [x, craneY, 12.97]);
    tube(GOLD, 0.87, [x, craneY, 13.45], [tip, craneY, 17], 0.45);
    tube(GOLD, 0.39, [x, craneY, 10.2], [x + 5 * s, craneY, 15], 0.23);
    box(GOLD, x - 1.08 * s, craneY, 13.97, 1.72, 2.26, 2.64);
    box(GLASS, x - 1.14 * s, craneY, 14.5, 1.03, 2.31, 1.16);
    tube(RUBBER, 0.046, [x, craneY, 15], [tip, craneY, 17.36]);
    tube(RUBBER, 0.045, [tip, craneY, 17], [tip, craneY, 10]);
    box(GOLD, tip, craneY, 10, 0.42, 0.4, 0.78);
  }
  box(WHITE, -37, 0, deck + 4.35, 14, 10.8, 8.7);
  for (let i = 0; i < 3; i++) {
    const z = deck + 2.9 * i;
    box(WHITE, -37, 0, z + 2.81, 15.9, 12.8, 0.23);
    for (const s of SIDES) {
      for (let j = 0; j < 7; j++) box(GLASS, -43 + 2 * j, 5.42 * s, z + 1.55, 0.87, 0.1, 1.15);
      for (let j = 0; j < 5; j++) box(GLASS, -37 + s * 7, 2 * j - 4, z + 1.55, 0.12, 1.24, 1.15);
      railing(WHITE, [[-44.8, 6.28 * s, z + 2.9], [-29.2, 6.28 * s, z + 2.9], [-29.2, 0, z + 2.9]]);
    }
  }
  bridge(-35, deck + 8.7, 8, 10.1);
  // Flanged discharge pipe on saddles, turning down at the stern.
  for (const x of [-78, -73, -68, -63, -58, -53, -48]) {
    box(NAVY, x, 0, deck + 0.7, 0.6, 2.84, 1.4);
    tube(STEEL, 1.03, [x, 0, deck + 1.8], [x + 0.38, 0, deck + 1.8]);
  }
  tube(0x859096, 0.88, [-82, 0, deck + 1.8], [-44, 0, deck + 1.8]);
  tube(0x859096, 0.88, [-81.2, 0, deck + 1.8], [-81.2, 0, deck - 3.86]);
  tube(STEEL, 1.12, [-81.2, 0, deck - 3.86], [-81.2, 0, deck - 4.26]);
}

function freighter({ box, tube, hull, bridge }) {
  hull([[-68, 8], [-61, 11], [41, 11], [54, 9], [65, 5], [70, 0.45]],
    [[-6, 0.7], [1.75, 0.91, RED], [9.5, 1, 0x293d50]], STEEL);
  box(WHITE, -52, 0, 17, 12, 15, 15);
  bridge(-50, 24.5, 7, 18);
  for (const s of SIDES) {
    for (let n = 0; n < 4; n++) box(GLASS, -52, s * 7.5, 12.8 + n * 3, 9.7, 0.16, 0.96);
  }
  box(RED, -60, 0, 17, 5, 6, 15);
  box(RUBBER, -60, 0, 24.7, 5.1, 6.1, 2);
  const paints = [0x915245, 0x457e8f, 0xaba391, 0x345164, 0xa65737, 0x5b7665, 0x903e33];
  for (let bay = 0; bay < 8; bay++) {
    const height = [4, 4, 3, 3, 4, 3, 2, 2][bay];
    for (let tier = 0; tier < height; tier++) {
      const x = -38 + bay * 12.3, z = 10.8 + tier * 2.65;
      const rows = bay === 7 ? 6 : 8;
      for (let row = 0; row < rows; row++) {
        const color = paints[(bay + tier * 3 + row * 4) % paints.length];
        box(color, x, 2.5 * (row - (rows - 1) / 2), z, 12, 2.44, 2.58);
      }
    }
  }
  tube(WHITE, 0.42, [62, 0, 9.5], [62, 0, 18.5], 0.18);
}

export function createVessels() {
  const group = new THREE.Group();
  const workboat = vessel("Tug", tug);
  workboat.position.set(104, -47, -2.05);
  workboat.rotation.z = .95;
  const cargo = vessel("Cargo", freighter);
  cargo.position.set(-273, -127, -2.05);
  cargo.rotation.z = -0.84;
  group.add(vessel("Dredger", dredger), workboat, cargo);
  return group;
}
