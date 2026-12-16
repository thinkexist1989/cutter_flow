// Shared vocabulary for the flow editor, the live graph and the 3D overlay.
export const labels = {
  approach: "到取料位", inspectTooth: "识别刀齿", grip: "夹紧工件", transfer: "到装配位",
  inspectSeat: "识别点位", assemble: "启动装配", release: "松开工件", home: "安全回位", wait: "等待"
};
const paths = {
  approach: "M3 6h10m-4-4 4 4-4 4M3 14l5 3 5-3 5 3 3-2M3 20h18M18 5v7m-3-3 3 3 3-3",
  inspectTooth: "M3 8V4h5m8 0h5v4m0 8v4h-5m-8 0H3v-4M8 16l1-5 3-5 3 5 1 5zM3 12h18",
  grip: "M3 4v4l4 3v6l-3 3M21 4v4l-4 3v6l3 3M8 5h8m-4 0v4m-2 10v-6h4v6z",
  transfer: "M3 6h18m-4-4 4 4-4 4M4 13l5-2 5 2v6l-5 2-5-2zM4 13l5 2 5-2m-5 2v6m8-4h4m-4-3h2",
  inspectSeat: "M12 2v5m0 10v5M2 12h5m10 0h5M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0m7 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  assemble: "M7 3h10v5l-5 7-5-7zM3 12v7h18v-7M9 8h6",
  release: "M3 5v12l3 3M21 5v12l-3 3M8 6h8M9 12h6v6H9zM5 9H1m2-2-2 2 2 2m16-2h4m-2-2 2 2-2 2",
  home: "M3 11l9-8 9 8M5 10v10h14V10M9 20v-7h6v7",
  wait: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0m9-5v5l3 2",
  tooth: "M4 21l2-9 5-10h2l5 10 2 9zM9 21v-6l3-3 3 3v6M7 11h10",
  folder: "M2 17V5a1 1 0 0 1 1-1h6l3 3h7v3M2 19l3-9h17l-3 9z",
  save: "M4 3h13l4 4v14H3V3h1m3 0v6h9V3M7 21v-8h10v8",
  export: "M5 10v11h14V10M12 15V2M7 7l5-5 5 5",
  play: "M6 4l13 8-13 8z", pause: "M6 4h4v16H6zM15 4h4v16h-4z", stop: "M5 5h14v14H5z",
  estop: "M8 2h8l6 6v8l-6 6H8l-6-6V8zM12 7v6m0 4v-.5",
  reset: "M4 11a8 8 0 1 1 2 7M4 4v7h7", plus: "M5 12h14M12 5v14", minus: "M5 12h14",
  up: "M6 15l6-6 6 6", down: "M6 9l6 6 6-6", right: "M3 12h18m-6-6 6 6-6 6",
  cross: "M6 6l12 12M6 18 18 6", check: "M4 12l5 5L20 6",
  cube: "M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10",
  monitor: "M2 12h5l3-9 4 18 3-9h5",
  index: "M4 10a8 8 0 1 1 1 7M4 4v6h6M12 8v4l4 2",
  rail: "M3 6v12M21 6v12M4 12h16m-12 3-3-3 3-3m8 0 3 3-3 3",
  link: "M8 3v5m8-5v5M5 8h14v2c0 9-14 9-14 0zM12 17v4"
};
export function icon(name, size = 16) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="${["play","pause","stop"].includes(name) ? "currentColor" : "none"}"><path d="${paths[name]}"/></svg>`;
}
export const num = value => String(value).padStart(2, "0");
export const $ = id => document.getElementById(id);
export const seat = task => `第 ${task.row} 排 · ${num(task.place)} 号座`;

export function progress(state) {
  const { plan, completed, phase, model, tasks } = state;
  const count = plan.routine.length;
  const total = count * tasks.length;
  const index = Math.min(completed, total - 1);
  const group = Math.floor(index / count);
  const job = tasks[group];
  const step = plan.routine[index % count];
  const next = step.action === "home" ? tasks[group + 1] : undefined;
  const indexing = state.telemetry?.indexing && (phase === "running" || phase === "paused");
  const display = indexing && step.action === "home" && !next;
  const target = indexing && next ? next : job;
  const label = display ? "整排展示" : indexing ? "刀盘分度" : labels[step.action];
  const phaseLabel = {
    idle: "待运行", running: "运行中", paused: "已暂停", stopped: "已停止", done: "已完成", error: "执行失败", estop: "已急停"
  }[phase];
  const detail = { closed: "未打开工位", loading: "正在加载", file: "模型预览", error: "加载失败" }[model];
  const status = phase === "estop" ? phaseLabel : detail || (state.tcp.active ? "外部输入" : phaseLabel);
  const active = phase === "running" || phase === "paused";
  return { count, total, index, group, job, target, label, active, status };
}
