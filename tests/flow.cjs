const test = require("node:test");
const assert = require("node:assert/strict");
const { initialPlan, parsePlan, compilePlan, program, Runner } = require("../out/flow.js");
const example = require("../examples/standard.cutterflow.json");
const full = require("../examples/full.cutterflow.json");
const schema = require("../schemas/plan.json");

test("the example, editor suggestions and default cycle agree", () => {
  const plan = parsePlan(example);
  const routine = initialPlan().routine;
  assert.deepEqual(plan.routine, routine);
  assert.deepEqual(schema.properties.routine.items.properties.action.enum,
    [...routine.map(op => op.action), "wait"]);
  const steps = compilePlan(plan);
  assert.equal(steps.length, 16);
  assert.deepEqual(steps[0], { action: "approach", row: 1, pick: 1, place: 1 });
  assert.deepEqual(steps[7], { action: "home", row: 1, pick: 1, place: 1, next: { row: 1, place: 2 } });
  assert.deepEqual(steps[8], { action: "approach", row: 1, pick: 2, place: 2 });
  assert.deepEqual(steps[15], { action: "home", row: 1, pick: 2, place: 2 });
  const { rows, ...legacy } = example;
  assert.deepEqual(rows, [1]);
  assert.deepEqual(initialPlan().rows, schema.properties.rows.default);
  assert.deepEqual(parsePlan(legacy), plan);
  assert.deepEqual(compilePlan(legacy), steps);
});

test("export preserves order, independent seat numbers and dwell times", () => {
  const plan = initialPlan();
  plan.jobs = [{ pick: 9, place: 1 }, { pick: 1, place: 9 }];
  plan.speed = 0.5;
  plan.routine.splice(2, 0, { action: "wait", ms: 1250 });
  const lines = program(parsePlan(plan)).trimEnd().split("\n");
  assert.match(lines[0], /CutterFlow SIM 1/);
  assert.match(lines[1], /仿真/);
  assert.equal(lines[2], "SPEED 0.5");
  const cycle = ["  INSPECT_TOOTH 700 MS", "  WAIT 1250 MS", "  GRIP",
    "  TRANSFER", "  INSPECT_SEAT 700 MS", "  ASSEMBLE", "  RELEASE", "  HOME"];
  assert.deepEqual(lines.slice(3), [
    "", "JOB PICK 9 PLACE 1 ROW 1", "  APPROACH WITH INDEX ROW 1 PLACE 1", ...cycle, "  INDEX ROW 1 PLACE 9", "END_JOB",
    "", "JOB PICK 1 PLACE 9 ROW 1", "  APPROACH", ...cycle, "  PRESENT ROW 1", "END_JOB", "END"
  ]);
});

test("rows are nonempty, distinct and each must accommodate a selected seat", () => {
  for (const rows of [null, 1, [], [1, 1], [2, 4, 2], [0], [7], [1.5], ["3"], [1, 2, 3, 4, 5, 6, 1]]) {
    assert.throws(() => parsePlan({ ...example, rows }), JSON.stringify(rows));
  }
  const jobs = [{ pick: 1, place: 9 }];
  for (const row of [2, 4, 6]) {
    assert.throws(() => parsePlan({ ...example, rows: [row], jobs }), /只有 8 个齿座/);
    assert.throws(() => parsePlan({ ...example, rows: [5, row], jobs }), /只有 8 个齿座/);
  }
  assert.deepEqual(parsePlan({ ...example, rows: [3, 5, 1], jobs }).jobs, jobs);
});

test("indexing follows physical task order, even across skipped seats and leading/trailing waits", () => {
  const wait = { action: "wait", ms: 100 };
  const plan = parsePlan({
    ...example, rows: [5, 2, 4, 1],
    jobs: [{ pick: 1, place: 9 }, { pick: 9, place: 7 }],
    routine: [wait, ...example.routine, wait]
  });
  const tasks = [
    { row: 5, pick: 1, place: 9 }, { row: 5, pick: 9, place: 7 },
    { row: 2, pick: 9, place: 7 }, { row: 4, pick: 9, place: 7 },
    { row: 1, pick: 1, place: 9 }, { row: 1, pick: 9, place: 7 }
  ];
  const runner = new Runner(initialPlan(), () => {});
  runner.configure(plan);
  assert.deepEqual(runner.state.tasks, tasks);
  const steps = compilePlan(plan);
  assert.equal(steps.length, 60);
  assert.deepEqual(steps.filter(s => s.refill).map(s => [s.action, s.row, s.place]),
    [["approach", 2, 7], ["approach", 4, 7], ["approach", 1, 9]]);
  assert.deepEqual(steps.filter(s => s.next).map(s => [s.action, s.next.row, s.next.place]),
    tasks.slice(1).map(t => ["home", t.row, t.place]));
  const pgm = program(plan);
  assert.match(pgm, /WAIT 100 MS\n  APPROACH WITH INDEX ROW 5 PLACE 9/);
  assert.match(pgm, /HOME\n  INDEX ROW 2 PLACE 7\n  WAIT 100 MS\nEND_JOB/);
  assert.equal(pgm.match(/REFILL_RACK\n  APPROACH/g).length, 3);
  assert.match(pgm, /HOME\n  PRESENT ROW 1\n  WAIT 100 MS\nEND_JOB\nEND\n$/);
});

test("a full six-row run completes 51 jobs with five rack refills in 408 steps", () => {
  const plan = parsePlan(full);
  const sent = [];
  const runner = new Runner(plan, msg => sent.push(msg));
  const { blades } = require("../models/station/station.json").cutter;
  const cadCounts = Array.from({ length: 6 }, (_, i) => blades[i % blades.length].length);
  assert.deepEqual(runner.state.capacities, cadCounts);
  const tasks = [9, 8, 9, 8, 9, 8].flatMap((count, r) =>
    Array.from({ length: count }, (_, i) => ({ row: r + 1, pick: i + 1, place: i + 1 })));
  assert.deepEqual(runner.state.tasks, tasks);
  runner.start();
  for (let i = 0; i < 408; i++) {
    const { index, runId, step } = sent[i];
    assert.equal(index, i);
    const t = Math.floor(i / 8);
    const expected = { ...tasks[t], ...plan.routine[i % 8] };
    if (i % 8 === 0 && i > 0 && tasks[t].place === 1) expected.refill = true;
    if (i % 8 === 7 && i < 407) expected.next = { row: tasks[t + 1].row, place: tasks[t + 1].place };
    assert.deepEqual(step, expected);
    runner.acknowledge(runId, index);
  }
  assert.equal(runner.state.completed, 408);
  assert.equal(runner.state.finishedAt.length, 408);
  assert.equal(runner.state.phase, "done");
  assert.equal(sent.at(-1).command, "stop");
  const pgm = program(plan);
  assert.equal(pgm.match(/REFILL_RACK/g).length, 5);
  assert.equal(pgm.match(/INDEX ROW/g).length, 51);
  assert.match(pgm, /PRESENT ROW 6\nEND_JOB\nEND\n$/);
});

test("only supported speeds and unique, in-range slots are accepted", () => {
  const jobs = Array.from({ length: 9 }, (_, i) => ({ pick: i + 1, place: 9 - i }));
  for (const speed of [0.5, 1, 2, 4]) {
    const plan = { ...example, jobs, speed };
    assert.deepEqual(parsePlan(plan), plan);
  }
  for (const override of [
    { version: 2 }, { speed: "1" }, { speed: 3 }, { typo: true },
    { jobs: [] }, { jobs: [...jobs, jobs[0]] }, { jobs: [null] },
    { jobs: [{ pick: 1, place: 2, extra: 3 }] },
    ...[0, 10, 2.1, "1", undefined].map(pick => ({ jobs: [{ pick, place: 1 }] })),
    { jobs: [{ pick: 1, place: 10 }] },
    { jobs: [jobs[0], { pick: 1, place: 1 }] },
    { jobs: [jobs[0], { pick: 2, place: 9 }] }
  ]) assert.throws(() => parsePlan({ ...example, ...override }), JSON.stringify(override));
});

test("only inspection steps may be omitted, and only inspections or waits take ms", () => {
  const { routine } = example;
  const base = routine.filter(op => !op.action.startsWith("inspect"));
  const wait = { action: "wait", ms: 100 };
  const validate = steps => parsePlan({ ...example, routine: steps });
  for (const steps of [base, ...["inspectTooth", "inspectSeat"].map(a => routine.filter(op => op.action !== a)),
    [...Array(17).fill(wait), ...base, { ...wait, ms: 60000 }]]) {
    assert.deepEqual(validate(steps).routine, steps);
  }
  for (const steps of [
    [...Array(19).fill(wait), ...base], routine.slice(0, -1), [...routine, routine[0]],
    [routine[1], ...base], [...base].reverse(), [null, ...base],
    [{ action: "unknown" }, ...base], [{ ...base[0], ms: 150 }, ...base.slice(1)],
    ...[99, 60001, 100.5, "700", undefined].map(ms => [{ ...wait, ms }, ...base]),
    ...base.map(op => routine.filter(item => item !== op)),
    ...["inspectTooth", "inspectSeat"].map(action => routine.map(op => op.action === action ? { action } : op))
  ]) assert.throws(() => validate(steps), JSON.stringify(steps));
});

function simulate() {
  const messages = [];
  const runner = new Runner(parsePlan(example), message => messages.push(message));
  runner.start();
  return { runner, messages, runId: messages[0].runId };
}

test("each matching acknowledgement advances one step, including across job boundaries", () => {
  const { runner, messages, runId } = simulate();
  const steps = compilePlan(example);
  for (const [index, step] of steps.entries()) {
    assert.deepEqual(messages[index], { type: "step", runId, index, speed: example.speed, step });
    runner.acknowledge(runId, index + 1);
    runner.acknowledge(runId, index - 1);
    assert.equal(messages.length, index + 1);
    runner.acknowledge(runId, index);
    assert.equal(runner.state.completed, index + 1);
  }
  assert.equal(runner.state.phase, "done");
  assert.deepEqual(messages.at(-1), { type: "motion", command: "stop", runId });
  runner.configure(initialPlan());
  assert.equal(runner.state.phase, "idle");
  assert.equal(runner.state.completed, 0);
});

test("pause freezes the clock and resume does not replay an in-flight motion", t => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const { runner, messages, runId } = simulate();
  now += 75;
  runner.pause("三维视图已隐藏");
  assert.equal(runner.state.phase, "paused");
  assert.equal(runner.state.reason, "三维视图已隐藏");
  now += 9000;
  assert.equal(runner.state.elapsedMs, 75);
  runner.resume();
  assert.equal(runner.state.reason, "");
  assert.deepEqual(messages.slice(1).map(m => m.command), ["pause", "resume"]);
  now += 25;
  runner.acknowledge(runId, 0);
  runner.stop();
  assert.deepEqual(runner.state.finishedAt, [100]);
  now += 200;
  assert.equal(runner.state.elapsedMs, 100);
});

test("a late acknowledgement during pause defers the next step until resume", () => {
  const { runner, messages, runId } = simulate();
  runner.pause();
  runner.acknowledge(runId, 0);
  runner.acknowledge(runId, 0);
  runner.start();
  runner.configure(initialPlan());
  runner.reset();
  assert.deepEqual(runner.state.plan, example);
  assert.equal(runner.state.completed, 1);
  assert.equal(messages.length, 2);
  runner.resume();
  assert.equal(messages.at(-1).index, 1);
  assert.equal(messages.length, 4);
});

test("stopping invalidates late messages, and a failed step never counts as complete", () => {
  const { runner, messages, runId } = simulate();
  runner.pause();
  runner.stop();
  runner.acknowledge(runId, 0);
  runner.resume();
  assert.equal(runner.state.phase, "stopped");
  runner.start();
  const current = messages.at(-1);
  assert.notEqual(current.runId, runId);
  runner.acknowledge(runId, 0);
  assert.equal(runner.state.completed, 0);
  runner.acknowledge(current.runId, 0, "轨迹点不存在");
  assert.equal(runner.state.phase, "error");
  assert.equal(runner.state.reason, "轨迹点不存在");
  assert.equal(runner.state.completed, 0);
  assert.equal(messages.at(-1).command, "stop");
});

test("emergency stop latches until reset", () => {
  const { runner, messages, runId } = simulate();
  runner.stop("estop");
  runner.acknowledge(runId, 0);
  runner.stop();
  runner.configure(initialPlan());
  runner.start();
  assert.equal(runner.locked, true);
  assert.deepEqual(runner.state.plan, example);
  assert.equal(messages.at(-1).command, "estop");
  runner.reset();
  assert.equal(messages.at(-1).command, "reset");
  runner.start();
  assert.equal(runner.state.phase, "running");
  assert.equal(messages.at(-1).index, 0);
});
