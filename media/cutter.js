import { Group, Matrix4, Vector3, MathUtils } from "three";
import { fkArm, J1_ZERO_Z, solveIk, wrapAngle } from "./ik.js";

const { degToRad, radToDeg, clamp } = MathUtils;
const translation = v => new Matrix4().makeTranslation(...v);

// The spindle and rack share the URDF base frame. Only the cutter visual and
// seated teeth rotate. The ladder, shaft support and robot stay on the base.
export class CutterHead {
  constructor(robot, config) {
    const visual = robot.visual.part_004_visual_11;
    if (!config || !visual) throw new Error("工位缺少绞刀盘或齿座标定");
    this.axis = new Vector3(...config.axis).normalize();
    this.hub = new Group();
    this.hub.name = "Cutter spindle";
    this.hub.position.fromArray(config.pivot);
    visual.parent.add(this.hub);
    this.hub.attach(visual);
    this.installed = new Map();

    // Express the tooth link in the seat frame, matching the centre of the
    // socket mouth to the tongue centreline at the taught insertion depth.
    const socket = translation(config.seatOffset)
      .multiply(new Matrix4().makeRotationX(-Math.PI / 2))
      .multiply(translation(config.toothBase).invert());

    // The two staggered blades repeat three times. Number adjacent blades in
    // increasing azimuth, preserving the physical seat order along each helix.
    this.rows = Array.from({ length: 6 }, (_, i) => {
      const turn = new Matrix4().makeRotationAxis(this.axis, Math.ceil(i / 2) * 2 * Math.PI / 3);
      return config.blades[i % 2].map(([point, normal, edge], j) => {
        const x = new Vector3(...normal).normalize();
        const z = x.clone().cross(new Vector3(...edge)).normalize();
        const p = new Vector3(...point).sub(this.hub.position);
        const frame = new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(p).premultiply(turn);
        const radial = new Vector3().setFromMatrixPosition(frame);
        // Zero azimuth faces the rail (-X). Lower the working azimuth towards
        // the small end to limit shoulder extension and keep the wrist bent.
        const up = this.axis.y * radial.z - this.axis.z * radial.y;
        const radius = Math.hypot(up, radial.x);
        const working = degToRad(18 + 8 * clamp((radius - 0.85) / 1.55, 0, 1));
        const azimuth = Math.atan2(up, -radial.x);
        return { key: `${i + 1}/${j + 1}`, angle: working - azimuth,
          azimuth, mount: frame.multiply(socket) };
      });
    });
    this.reset();
  }

  reset() {
    for (const tooth of this.installed.values()) tooth.removeFromParent();
    this.installed.clear();
    this.rotate(0);
  }

  rotate(angle) {
    this.angle = angle;
    this.hub.quaternion.setFromAxisAngle(this.axis, angle);
  }

  seat({ row = 1, place }) {
    const seat = this.rows[row - 1]?.[place - 1];
    if (!seat) throw new Error(`第 ${row} 排没有 ${place} 号齿座`);
    return seat;
  }

  // Once the final tooth is in, present the whole last blade to the deck view.
  presentation(row) {
    const seats = this.rows[row - 1];
    const first = seats[0].azimuth;
    const span = wrapAngle(seats.at(-1).azimuth - first);
    return degToRad(39) - first - span / 2;
  }

  indexTo(angle) {
    const start = this.angle;
    const delta = wrapAngle(angle - start);
    if (Math.abs(delta) < 1e-7) return null;
    return { indexing: true, ms: 550 + Math.abs(radToDeg(delta)) * 22,
      apply: s => this.rotate(start + delta * s) };
  }

  mount(tooth, seat) {
    if (this.installed.has(seat.key)) throw new Error(`齿座 ${seat.key} 已有刀齿`);
    this.hub.add(tooth);
    seat.mount.decompose(tooth.position, tooth.quaternion, tooth.scale);
    this.installed.set(seat.key, tooth);
  }

  // Plan in station coordinates from the actual grip transform. A different
  // rack-to-seat pairing must not change the final position of the socket.
  path(tooth, seat) {
    if (Math.abs(wrapAngle(this.angle - seat.angle)) > 1e-6) throw new Error("绞刀盘尚未分度到位");
    tooth.updateMatrix();
    this.hub.updateMatrix();
    const flange = this.hub.matrix.clone().multiply(seat.mount).multiply(tooth.matrix.clone().invert());
    const position = new Vector3().setFromMatrixPosition(flange);
    const orientation = [0, 1, 2].map(i => [0, 1, 2].map(j => flange.elements[i + 4 * j]));
    // Centre J1 under the flange along the rail. Keep the rail stationary
    // through the stroke. Retract 480 mm so the jaws clear the tooth tip
    // before the wrist swings back home.
    const rail = clamp(position.z - J1_ZERO_Z, 0, 2.6);
    const outward = new Vector3(0, -1, 0).transformDirection(seat.mount).applyQuaternion(this.hub.quaternion);
    const samples = [];
    let seed = [180, 40, -55, 0, -55, 90].map(degToRad);
    for (let i = 0; i <= 12; i++) {
      const target = position.clone().addScaledVector(outward, i * 0.04);
      const { q } = solveIk(rail, target.toArray(), orientation, seed);
      const fk = fkArm(rail, q);
      // Also check the full rotation: the skew residual vanishes near 180°.
      if (!q.every(Number.isFinite) || target.distanceTo(new Vector3(...fk.t)) > 0.00015 ||
          fk.R.some((row, r) => row.some((v, c) => Math.abs(v - orientation[r][c]) > 0.0002))) {
        throw new Error(`齿座 ${seat.key} 的装配路径不可达`);
      }
      seed = q.map((angle, j) => seed[j] + wrapAngle(angle - seed[j]));
      samples.push(seed);
    }
    return { rail, samples };
  }
}
