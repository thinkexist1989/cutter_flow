import { modouJointsToUrdf, solveIkRobust, waypointToJ6Target, wrapAngle } from "./ik.js";

// One clock for the arm, gripper, detection delays and dwell steps. Each phase is
// sampled by the render loop. Dropping the job also drops all its pending phases.
export class StationMotion {
  constructor(robot, config, trajectories, postMessage) {
    if (!config?.joints || !config.home || !trajectories?.teeth?.length) {
      throw new Error("工位关节或轨迹配置不完整");
    }
    this.robot = robot;
    this.config = config;
    this.trajectories = trajectories;
    this.post = postMessage;
    const names = config.joints;
    this.rail = robot.joints[names.rail];
    this.arm = [names.j1, names.j2, names.j3, names.j4, names.j5, names.j6].map(name => robot.joints[name]);
    this.gripper = robot.links.link_010;
    this.jaws = [robot.visual.part_019_visual_3, robot.visual.part_029_visual_4];
    if (!this.gripper || !this.rail || this.arm.includes(undefined) || this.jaws.includes(undefined)) {
      throw new Error("工位缺少关节或夹爪");
    }
    this.openZ = this.jaws.map(jaw => jaw.position.z);
    this.rack = new Map();
    for (const { id } of trajectories.teeth) {
      const tooth = robot.links[`tooth_${id}`];
      if (!tooth) throw new Error(`工位缺少刀齿 ${id}`);
      tooth.updateMatrix();
      this.rack.set(id, { tooth, parent: tooth.parent, matrix: tooth.matrix.clone() });
    }
    this.runId = null;
    this.locked = false;
    this.paused = false;
    this.job = null;
    this.lastReport = -Infinity;
    this.pendingReport = false;
    this.restore();
  }

  restore() {
    this.carried = null;
    for (const { tooth, parent, matrix } of this.rack.values()) {
      if (tooth.parent !== parent) parent.add(tooth);
      matrix.decompose(tooth.position, tooth.quaternion, tooth.scale);
    }
    this.setGrip(0);
    for (const [name, value] of Object.entries(this.config.home)) {
      this.robot.joints[name].setJointValue(value);
    }
    this.robot.updateMatrixWorld(true);
  }

  get busy() {
    // The extension supplies one step at a time. Stay interlocked between them.
    return this.runId !== null || this.locked;
  }

  report(force = false) {
    const now = performance.now();
    if (!force && now - this.lastReport < 100) return;
    this.lastReport = now;
    this.pendingReport = false;
    const { zero_mm, sign } = this.config.rail;
    this.post({
      type: "telemetry",
      railMm: zero_mm + sign * this.rail.angle * 1000,
      jointsDeg: this.arm.map(joint => joint.angle * 180 / Math.PI),
      gripperOpen: this.closed < 0.5,
      carried: this.carried
    });
  }

  setGrip(amount) {
    this.closed = amount;
    const travel = amount * this.config.gripper.closed;
    this.jaws[0].position.z = this.openZ[0] - travel;
    this.jaws[1].position.z = this.openZ[1] + travel;
  }

  grip(target) {
    const from = this.closed;
    return { ms: 280, apply: s => this.setGrip(from + (target - from) * s) };
  }

  move(targets, ms, exact = false) {
    const axes = Object.entries(targets).map(([name, value]) => {
      const joint = this.robot.joints[name];
      if (!joint || !Number.isFinite(value)) throw new Error(`关节目标无效 · ${name}`);
      const from = joint.angle;
      let delta = value - from;
      if (!exact && joint.jointType === "revolute") {
        // Repeated cycles can accumulate full turns. Pick an equivalent angle
        // inside the URDF limits so the visual cannot clamp short of its target.
        const shortest = wrapAngle(delta);
        if (from + shortest >= joint.limit.lower && from + shortest <= joint.limit.upper) {
          delta = shortest;
        }
      }
      return { joint, from, delta };
    });
    return {
      ms, apply: s => {
        for (const { joint, from, delta } of axes) joint.setJointValue(from + delta * s);
      }
    };
  }

  waypoint(id, name) {
    const tooth = this.trajectories.teeth.find(t => t.id === id);
    const wp = tooth?.waypoints.find(point => point.name === name);
    if (!wp) throw new Error(`缺少轨迹点 · ${id} / ${name}`);
    const { zero_mm, sign } = this.config.rail;
    const rail = sign * (wp.rail_mm - zero_mm) / 1000;
    let result;
    if (wp.joints_deg?.length === 6) {
      result = modouJointsToUrdf(wp.joints_deg);
    } else {
      const { pd, Rd } = waypointToJ6Target(wp, this.trajectories.tcp_to_j6_z_mm, rail);
      result = solveIkRobust(rail, pd, Rd, this.arm.map(joint => joint.angle));
    }
    if (!result.ok) throw new Error(`轨迹点不可达 · ${id} / ${name}`);
    const targets = { [this.rail.name]: rail };
    this.arm.forEach((joint, i) => { targets[joint.name] = result.q[i]; });
    return this.move(targets, 1800);
  }

  *plan({ action, pick, place, ms }) {
    switch (action) {
      case "approach":
        yield this.waypoint(pick, "pick_approach");
        break;
      case "inspectTooth":
      case "inspectSeat":
      case "wait":
        yield { ms: ms ?? 700 };
        break;
      case "grip": {
        const slot = this.rack.get(pick);
        if (!slot || this.carried !== null || slot.tooth.parent !== slot.parent) {
          throw new Error(`无法从料架夹取刀齿 ${pick}`);
        }
        yield this.waypoint(pick, "pick");
        yield this.grip(1);
        this.gripper.attach(slot.tooth);
        this.carried = pick;
        yield this.waypoint(pick, "pick_lift");
        break;
      }
      case "transfer":
        yield this.waypoint(place, "assemble_approach");
        break;
      case "assemble":
        yield this.waypoint(place, "assemble");
        break;
      case "release":
        if (this.carried !== pick) throw new Error(`夹具未持有刀齿 ${pick}`);
        this.release();
        yield this.grip(0);
        yield this.waypoint(place, "assemble_retract");
        break;
      case "home":
        yield this.move(this.config.home, 2000, true);
        break;
      case "夹紧":
        yield this.grip(1);
        break;
      case "松开":
        this.release();
        yield this.grip(0);
        break;
      default:
        throw new Error(`未知工序 · ${action}`);
    }
  }

  release() {
    if (this.carried === null) return;
    this.robot.attach(this.rack.get(this.carried).tooth);
    this.carried = null;
  }

  finish(error) {
    const { request } = this.job;
    this.job = null;
    this.report(true);
    if (request) {
      const { runId, index } = request;
      this.post({ type: "stepDone", runId, index, error: error?.message });
    }
  }

  advance(now) {
    const next = this.job.phases.next();
    if (next.done) {
      this.finish();
      return;
    }
    this.job.phase = next.value;
    this.job.last = now;
    this.job.elapsed = 0;
    this.report(true);
  }

  tick(now = performance.now()) {
    // Flush the final sample even if a TCP burst stops inside the 100 ms window.
    if (this.pendingReport) this.report();
    const job = this.job;
    if (!job || this.paused) return;
    try {
      job.elapsed += Math.max(0, now - job.last) * job.speed;
      job.last = now;
      const u = Math.min(1, job.elapsed / Math.max(1, job.phase.ms));
      job.phase.apply?.(u * u * (3 - 2 * u));
      if (u === 1) this.advance(now);
      else if (job.phase.apply) this.report();
    } catch (error) {
      this.finish(error);
    }
  }

  start(step, request) {
    this.job = { request, phases: this.plan(step), speed: request?.speed ?? 1 };
    try {
      this.advance(performance.now());
    } catch (error) {
      this.finish(error);
    }
  }

  manual(action) {
    if (action === "夹紧" || action === "松开") {
      this.start({ action });
      return;
    }
    const match = /^(导轨|J[1-6]) ([+-])$/.exec(action);
    if (!match) return;
    const rail = match[1] === "导轨";
    const joint = rail ? this.rail : this.arm[Number(match[1][1]) - 1];
    const step = rail ? this.config.steps.rail_m : this.config.steps.joint_rad;
    joint.setJointValue(joint.angle + (match[2] === "+" ? step : -step));
    this.report(true);
  }

  handle(message) {
    const { type, command, runId } = message;
    if (type === "motion") {
      if (command === "reset" || command === "estop" || (command === "stop" && runId === this.runId)) {
        this.job = null;
        this.runId = null;
        this.paused = false;
        if (command === "estop") this.locked = true;
        if (command === "reset") {
          this.locked = false;
          this.restore();
        }
        this.report(true);
      } else if (runId === this.runId) {
        if (command === "pause") {
          this.paused = true;
          this.report(true);
        } else if (command === "resume") {
          this.paused = false;
          if (this.job) this.job.last = performance.now();
        }
      }
    } else if (type === "step") {
      const expected = this.runId === null ? message.index === 0 : this.runId === runId;
      if (this.locked || !expected) {
        this.post({ type: "stepDone", runId, index: message.index, error: "请先复位工位" });
        return;
      }
      if (this.job?.request) return;
      if (message.index === 0) {
        this.runId = runId;
        this.restore();
      }
      this.start(message.step, message);
    } else if (!this.busy && type === "manual") {
      this.manual(message.action);
    } else if (!this.busy && type === "jointAngles") {
      for (const [name, value] of Object.entries(message.angles)) {
        if (Number.isFinite(value)) this.robot.joints[name]?.setJointValue?.(value);
      }
      this.pendingReport = true;
      this.report();
    }
  }
}
