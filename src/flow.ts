export const operations = [
  "approach", "inspectTooth", "grip", "transfer",
  "inspectSeat", "assemble", "release", "home"
] as const;
export type Action = typeof operations[number] | "wait";
export interface Operation { action: Action; ms?: number }
export interface Job { pick: number; place: number }
export interface Plan { version: 1; speed: number; rows?: number[]; jobs: Job[]; routine: Operation[] }
export interface Task extends Job { row: number }
export interface Step extends Operation, Task { refill?: true; next?: { row: number; place: number } }
export type Phase = "idle" | "running" | "paused" | "stopped" | "done" | "error" | "estop";

// Physical seat count on each of the six cutter blades, in CAD row order.
const seats = [9, 8, 9, 8, 9, 8] as const;

export function initialPlan(): Plan {
  return {
    version: 1, speed: 1, rows: [1], jobs: [{ pick: 1, place: 1 }],
    routine: operations.map(action => action.startsWith("inspect") ? { action, ms: 700 } : { action })
  };
}

function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) {
    throw new Error(`配置字段应为 ${keys.join("、")}`);
  }
  return value as Record<string, unknown>;
}

export function parsePlan(value: unknown): Plan {
  const { version, speed, rows = [1], jobs, routine } = object(value, ["version", "speed", "rows", "jobs", "routine"]);
  if (version !== 1) throw new Error("只支持版本 1 的 CutterFlow 配置");
  if (typeof speed !== "number" || ![0.5, 1, 2, 4].includes(speed)) throw new Error("仿真倍率无效");
  if (!Array.isArray(rows) || !rows.length || rows.length > seats.length ||
      rows.some(row => !Number.isInteger(row) || row < 1 || row > seats.length)) {
    throw new Error("请选择 1 至 6 排，排号应为 1 至 6 的整数");
  }
  if (new Set(rows).size !== rows.length) throw new Error("同一排只能选择一次");
  if (!Array.isArray(jobs) || jobs.length < 1 || jobs.length > 9) throw new Error("请选择 1 至 9 颗刀齿");
  const parseSlot = (id: unknown, slots: Set<number>, name: string) => {
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 9) throw new Error(`${name}应为 1 至 9`);
    if (slots.has(id)) throw new Error(`${name} ${id} 重复使用`);
    slots.add(id);
    return id;
  };
  const picks = new Set<number>(), places = new Set<number>();
  const pairs = jobs.map(item => {
    const job = object(item, ["pick", "place"]);
    return { pick: parseSlot(job.pick, picks, "刀齿"), place: parseSlot(job.place, places, "齿座") };
  });
  for (const row of rows) {
    const count = seats[row - 1];
    if (!pairs.some(job => job.place <= count)) {
      throw new Error(`第 ${row} 排只有 ${count} 个齿座，请至少配置一个可用齿座`);
    }
  }
  if (!Array.isArray(routine) || routine.length < 6 || routine.length > 24) throw new Error("每组应包含 6 至 24 个步骤");
  // Preserve the physical sequence. Only inspections and dwell times are optional.
  let next = 0;
  const sequence = routine.map((item): Operation => {
    const { action, ms } = object(item, ["action", "ms"]);
    if (action !== "wait") {
      if (operations[next]?.startsWith("inspect") && action !== operations[next]) next++;
      if (next >= operations.length || action !== operations[next++]) throw new Error("工序顺序错误，检查取料、夹紧、转运、装配、松开和回位");
    }
    if (action === "wait" || action === "inspectSeat" || action === "inspectTooth") {
      if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 100 || ms > 60000) {
        throw new Error("识别或等待时间应为 100 至 60000 毫秒的整数");
      }
      return { action, ms };
    }
    if (ms !== undefined) throw new Error("只有识别和等待步骤可设置时间");
    return { action: action as Action };
  });
  if (next !== operations.length) throw new Error("工序不完整，最后应安全回位");
  return { version, speed, rows: [...rows], jobs: pairs, routine: sequence };
}

// Compile the physical task list before linking steps. A skipped ninth seat must
// never become a target for indexing, even when it heads the next row's jobs.
function compile(plan: Plan) {
  const tasks = (plan.rows ?? [1]).flatMap(row => plan.jobs
    .filter(job => job.place <= seats[row - 1])
    .map(job => ({ row, ...job })));
  const steps = tasks.flatMap((task, i) => plan.routine.map(operation => {
    const step: Step = { ...task, ...operation };
    if (step.action === "approach" && i > 0 && task.row !== tasks[i - 1].row) step.refill = true;
    const next = tasks[i + 1];
    if (step.action === "home" && next) step.next = { row: next.row, place: next.place };
    return step;
  }));
  return { tasks, steps };
}

export function compilePlan(plan: Plan): Step[] {
  return compile(plan).steps;
}

export function program(plan: Plan): string {
  const lines = [
    "# CutterFlow SIM 1 | 铰刀刀齿装配工艺包",
    "# 仅供仿真与工序核对，禁止直接下发控制器",
    `SPEED ${plan.speed}`
  ];
  const cycle = plan.routine.length;
  for (const [i, step] of compilePlan(plan).entries()) {
    const { row, pick, place, action, ms, refill, next } = step;
    if (i % cycle === 0) lines.push("", `JOB PICK ${pick} PLACE ${place} ROW ${row}`);
    if (refill) lines.push("  REFILL_RACK");
    const index = i < cycle && action === "approach" ? ` WITH INDEX ROW ${row} PLACE ${place}` : "";
    lines.push(`  ${action.replace(/([A-Z])/g, "_$1").toUpperCase()}${ms ? " " + ms + " MS" : ""}${index}`);
    if (action === "home") {
      lines.push(next ? `  INDEX ROW ${next.row} PLACE ${next.place}` : `  PRESENT ROW ${row}`);
    }
    if (i % cycle === cycle - 1) lines.push("END_JOB");
  }
  return [...lines, "END", ""].join("\n");
}

export type MotionMessage =
  | { type: "motion"; command: "pause" | "resume" | "stop" | "estop" | "reset"; runId: number }
  | { type: "step"; runId: number; index: number; speed: number; step: Step };

// The simulator acknowledges a step only after its final animation frame.
// A paused step may already be finishing when the pause crosses the wire.
export class Runner {
  private runId = 0;
  private pending = false;
  private phase: Phase = "idle";
  private completed = 0;
  private reason = "";
  private started = 0;
  private elapsed = 0;
  private finishedAt: number[] = [];
  private compiled: { tasks: Task[]; steps: Step[] };

  constructor(private plan: Plan, private send: (message: MotionMessage) => void) {
    this.compiled = compile(plan);
  }

  get active() { return this.phase === "running" || this.phase === "paused"; }
  get locked() { return this.phase === "estop"; }
  get state() {
    const elapsedMs = this.elapsed + (this.phase === "running" ? Date.now() - this.started : 0);
    return { plan: this.plan, tasks: this.compiled.tasks, capacities: seats, phase: this.phase,
      completed: this.completed, reason: this.reason, finishedAt: this.finishedAt, elapsedMs };
  }

  configure(plan: Plan) {
    if (this.active || this.locked) return;
    this.plan = plan;
    this.compiled = compile(plan);
    this.clear();
  }

  private clear() {
    this.completed = this.elapsed = 0;
    this.finishedAt = [];
    this.reason = "";
    this.phase = "idle";
    this.pending = false;
  }

  private dispatch() {
    this.pending = true;
    this.send({ type: "step", runId: this.runId, index: this.completed, speed: this.plan.speed, step: this.compiled.steps[this.completed] });
  }

  start() {
    if (this.active || this.locked) return;
    this.clear();
    this.runId++;
    this.phase = "running";
    this.started = Date.now();
    this.dispatch();
  }

  private motion(command: "pause" | "resume" | "stop" | "estop" | "reset") {
    this.send({ type: "motion", command, runId: this.runId });
  }

  pause(reason = "") {
    if (this.phase !== "running") return;
    this.elapsed += Date.now() - this.started;
    this.phase = "paused";
    this.reason = reason;
    this.motion("pause");
  }

  resume() {
    if (this.phase !== "paused") return;
    this.reason = "";
    this.phase = "running";
    this.started = Date.now();
    this.motion("resume");
    if (!this.pending) this.dispatch();
  }

  acknowledge(runId: number, index: number, error?: string) {
    if (!this.active || !this.pending || this.runId !== runId || index !== this.completed) return;
    this.pending = false;
    if (error) return this.stop("error", error);
    this.finishedAt.push(this.state.elapsedMs);
    this.completed++;
    if (this.completed === this.compiled.steps.length) return this.stop("done");
    if (this.phase === "running") this.dispatch();
  }

  stop(result: "estop" | "stopped" | "error" | "done" = "stopped", reason = "") {
    if (!this.active && result !== "estop") return;
    if (this.phase === "running") this.elapsed += Date.now() - this.started;
    this.phase = result;
    this.pending = false;
    this.reason = reason;
    this.motion(result === "estop" ? "estop" : "stop");
  }

  reset() {
    if (this.active) return;
    this.clear();
    this.motion("reset");
  }
}
