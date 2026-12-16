import * as THREE from "three";
import { vessel } from "./vessels.js";

const yellow = 0xffbb28, steel = 0x7d939c, white = 0xf3f1db, black = 0x222429;
const orange = 0xf24d16, navy = 0x20456d;

// The datum is the top of the two side platforms in part_001, 625 mm.
function fittings({ box, tube, ring, railing, bitts }) {
  for (const s of [-1, 1]) {
    const y = 5.8 * s;
    // Outer safety rails stop at the enclosed feed rack on the robot side.
    const stairY = s === 1 ? 3.42 : y;
    const path = [[-5.45, stairY, 5.625], [-2.22, stairY, 5.625], [2.78, stairY, .625]];
    if (s < 0) path.push([7, y, .625]);
    railing(yellow, path, 1.02);
    railing(yellow, [[7, y, .625], [9.68, y, .625], [9.68, 3.32*s, .625],
      [7.46, 3.32*s, .625], [7.46, 0, .625]], 1.02);
    bitts(8.85, 4.67*s, .625);
    // Welded kick plates, flange stiffeners and anti-slip treads on the approaches.
    box(yellow, 6.25, 5.857*s, .68, 6.95, .06, .12);
    box(0xbb881e, 6.27, 5.908*s, .084, 6.98, .028, .054);
    for (let i = 0; i < 12; i++) box(yellow, 2.91 + i*.61, 5.91*s, .33, .05, .04, .56);
    for (let i = 0; i < 24; i++) {
      const step = i * 5 / 24;
      box(steel, 2.68-step, 3.99*s, .763+step, .224, 1.08, .063);
      box(yellow, 2.776-step, 3.99*s, .797+step, .034, 1.085, .012);
    }
    // Winch ropes from the gantry to the raised cutter ladder.
    for (const x of [-4.8, -4.54]) {
      tube(black, .035, [x, 1.15*s, 15.96], [1.17 + x + 4.8, .68*s, 1.53]);
    }
    tube(steel, .29, [1.3, .45*s, 1.55], [1.3, .84*s, 1.55]);
    tube(yellow, .16, [1.3, .82*s, 1.55], [1.3, .89*s, 1.55]);
    // Fixed sheave boxes and upper inspection gallery.
    box(steel, -4.67, 1.15*s, 15.87, 1.8, .85, .74);
    railing(yellow, [[-5.98, 9.8*s, 17.913], [-3.37, 9.8*s, 17.913], [-3.37, 0, 17.913]]);
    tube(yellow, .055, [-3.58, s*9.4, 17.9], [-3.58, s*9.4, 19.45]);
    box(white, -3.51, s*9.4, 19.48, .45, .65, .38);
    for (let i = 0; i < 6; i++) box(steel, -18.7 + i*2, 7.52*s, 4.75, .77, .06, .14);
  }

  // Lifebuoys and reflective bands.
  for (const [x, y] of [[7.9, 5.88], [7.9, -5.88], [7.88, -3.25]]) {
    ring(orange, x, y, 1.19, .31, .083);
    for (const s of [-1, 1]) {
      box(white, x+.31*s, y, 1.19, .17, .17, .102);
      box(white, x, y, 1.19+.31*s, .102, .17, .17);
    }
  }

  // Recessed rail fasteners, rack ribs and slots. Keep the whole slide path clear.
  for (const y of [3.392, 4.145]) {
    box(0x53606c, 5.034, y, 1.195, 3.79, .082, .002);
    for (let i = 0; i < 18; i++) {
      const x = 3.245 + .21*i;
      tube(black, .019, [x, y, 1.196], [x, y, 1.198]);
    }
  }
  for (const y of [3.19, 4.35]) {
    box(yellow, 5.034, y, .932, 3.8, .022, .047);
    for (let i = 0; i < 10; i++) box(steel, 3.32+i*.38, y, .766, .054, .035, .272);
  }
  for (let i = 0; i <= 9; i++) {
    const x = Math.max(3.63, Math.min(6.917, 3.566 + .38*i));
    box(navy, x, 5.808, 1.07, .029, .036, .882);
    for (const z of [.723, 1.42]) tube(steel, .011, [x, 5.817, z], [x, 5.84, z]);
  }
  box(steel, 5.28, 5.816, 1.554, 3.34, .043, .042);
  box(navy, 5.28, 5.816, .688, 3.34, .043, .098);

  // Weatherproof control cabinet with a recessed door, louvres and signal stack.
  box(steel, 3.077, 5.798, 1.2, .729, .028, 1.1);
  box(0xd2ddd9, 3.077, 5.818, 1.2, .694, .018, 1.066);
  box(black, 2.82, 5.84, 1.19, .038, .04, .192);
  for (let i = 0; i < 7; i++) box(steel, 3.145, 5.837, .78+i*.027, .35, .028, .012);
  box(navy, 3.066, 5.842, 1.545, .495, .03, .164);
  box(steel, 3.066, 5.49, 1.8, .864, .692, .037);
  tube(black, .043, [2.835, 5.55, 1.81], [2.835, 5.55, 2.02]);
  for (const [i, tint] of [0x25ac76, yellow, 0xd6361e].entries()) {
    const z = 2.02+.065*i;
    tube(tint, .045, [2.835, 5.55, z], [2.835, 5.55, z+.061]);
  }
}

// Paint the slot numbers in physical order. The outward-facing surface is +Y.
function markings(cabinet = false) {
  const canvas = document.createElement("canvas");
  canvas.width = 2048;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#edf4ef";
  ctx.textAlign = "center";
  if (cabinet) {
    ctx.font = "bold 220px Arial";
    ctx.fillText("ER155-3200", 1024, 205);
  } else {
    ctx.font = "bold 94px Arial";
    for (let i = 0; i < 9; i++) {
      const x = (6.936 - 3.756 - .38*i) / 3.32 * canvas.width;
      ctx.fillText(String(i + 1).padStart(2, "0"), x, 113);
      ctx.fillRect(x - 27, 142, 54, 6);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3.32, .415),
    new THREE.MeshStandardMaterial({ map, alphaTest: .4, roughness: .7 }));
  mesh.rotation.set(Math.PI/2, Math.PI, 0);
  if (cabinet) {
    mesh.scale.setScalar(.19);
    mesh.position.set(3.066, 5.859, 1.545);
  } else {
    mesh.position.set(5.276, 5.804, 1.293);
  }
  return mesh;
}

export function createDeck() {
  const group = vessel("Deck fittings", fittings);
  group.add(markings(), markings(true));
  return group;
}
