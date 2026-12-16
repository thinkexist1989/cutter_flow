const test = require("node:test");
const assert = require("node:assert/strict");
const { initialPlan, parsePlan, compilePlan, program, Runner } = require("../out/flow.js");
const example = require("../examples/standard.cutterflow.json");
const schema = require("../schemas/plan.json");

test("the example, editor suggestions and default cycle agree", () => {
  const plan = parsePlan(example);
  const routine = initialPlan().routine;
  assert.deepEqual(plan.routine, routine);
  assert.deepEqual(schema.properties.routine.items.properties.action.enum,
    [...routine.map(op => op.action), "wait"]);
  const steps = compilePlan(plan);
  assert.equal(steps.length, 16);
  assert.deepEqual(steps[0], { action: "approach", pick: 1, place: 1 });
  assert.deepEqual(steps[8], { action: "approach", pick: 2, place: 2 });
  assert.deepEqual(steps[15], { action: "home", pick: 2, place: 2 });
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
  const cycle = ["  APPROACH", "  INSPECT_TOOTH 700 MS", "  WAIT 1250 MS", "  GRIP",
    "  TRANSFER", "  INSPECT_SEAT 700 MS", "  ASSEMBLE", "  RELEASE", "  HOME", "END_JOB"];
  assert.deepEqual(lines.slice(3), ["", "JOB PICK 9 PLACE 1", ...cycle,
    "", "JOB PICK 1 PLACE 9", ...cycle, "END"]);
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
