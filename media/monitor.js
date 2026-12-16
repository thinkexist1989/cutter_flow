import { $, icon, labels, num, progress, seat } from "./ui.js";

const vscode = acquireVsCodeApi();
$("app").innerHTML = `
  <header class="between">
    <div class="row headline">
      <span class="dot"></span><h1 id="phase"></h1><span id="now" aria-live="polite"></span>
      <select id="jump" aria-label="定位齿座" title="跳转到指定齿座的装配流程"></select>
      <button id="follow" hidden>跟随当前</button>
    </div>
    <div class="row totals">
      <span id="count"></span><progress id="meter" aria-label="已完成步骤"></progress>
      <span class="row time">${icon("wait", 15)}<time id="time">00:00</time></span>
    </div>
  </header>
  <p id="notice" role="alert" hidden></p>
  <div id="graph" tabindex="0" aria-label="装配流程图"></div>
  <div id="joints" aria-label="机械臂关节角度">
    ${Array.from({ length: 6 }, (_, i) => `<div>
      <svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15" fill="none" stroke="var(--rim)" stroke-width="2"/>
        <path d="M18 1v4M18 31v4M1 18h4M31 18h4" stroke="currentColor"/>
        <path id="needle${i}" d="M18 18V6" stroke="var(--tint)" stroke-width="2" stroke-linecap="round"/>
        <circle cx="18" cy="18" r="2.5" fill="var(--tint)"/>
      </svg>
      <div>J${i+1}<output id="deg${i}">—</output></div>
    </div>`).join("")}
  </div>
  <footer>
    <span id="cutter">${icon("index")}<span id="indexing">刀盘</span><b id="degrees">—</b></span>
    <span>${icon("assemble")}已装 <b id="installed">—</b></span>
    <span>${icon("link")}<b id="tcp"></b></span>
    <span>${icon("rail")}导轨 <b id="rail">—</b></span>
    <span>${icon("grip")}夹具 <b id="grip">—</b></span>
    <span>${icon("tooth")}夹持 <b id="tooth">—</b></span>
    <span id="speed"></span>
  </footer>`;

let state;
let received;
function clock() {
  if (!state) return;
  const elapsed = state.elapsedMs + (state.phase === "running" ? performance.now() - received : 0);
  const seconds = Math.floor(elapsed / 1000);
  $("time").textContent = num(Math.floor(seconds / 60)) + ":" + num(seconds % 60);
  const currentTime = $("currentTime");
  if (currentTime) currentTime.textContent = duration(elapsed - (state.finishedAt.at(-1) ?? 0));
}
const duration = ms => (ms / 1000).toFixed(2) + " s";
setInterval(clock, 250);

function describe(action, pick, place, ms, next) {
  switch (action) {
    case "approach": return `移至料架 ${num(pick)} 号取料点上方`;
    case "inspectTooth": return `模拟识别 ${num(pick)} 号刀齿 · ${ms / 1000} s`;
    case "grip": return `下降，夹紧并提起 ${num(pick)} 号刀齿`;
    case "transfer": return `将刀齿移至 ${num(place)} 号齿座前方`;
    case "inspectSeat": return `模拟定位 ${num(place)} 号齿座 · ${ms / 1000} s`;
    case "assemble": return `沿齿座轴线进入 ${num(place)} 号装配点`;
    case "release": return "松开夹爪，退出装配点";
    case "home": return next ? `回位后分度至${seat(next)}` : "回位后旋转刀盘展示装配排";
    case "wait": return "保持当前位置和夹爪状态";
  }
}

function telemetry(data) {
  const changed = state.telemetry?.indexing !== data?.indexing;
  state.telemetry = data;
  if (changed) updateCurrent();
  $("joints").hidden = !data;
  data?.jointsDeg.forEach((angle, i) => {
    $("deg" + i).textContent = angle.toFixed(2) + "°";
    $("needle" + i).setAttribute("transform", `rotate(${angle} 18 18)`);
  });
  $("rail").textContent = data ? data.railMm.toFixed(1) + " mm" : "—";
  $("grip").textContent = data ? (data.gripperOpen ? "松开" : "夹紧") : "—";
  $("tooth").textContent = !data ? "—" : data.carried ? "刀齿 " + num(data.carried) : "无";
  $("degrees").textContent = Number.isFinite(data?.cutterDeg) ? data.cutterDeg.toFixed(1) + "°" : "—";
  $("indexing").textContent = data?.indexing ? (state.phase === "paused" ? "分度暂停" : "分度中") : "刀盘";
  $("cutter").classList.toggle("turning", !!data?.indexing);
  $("installed").textContent = Number.isFinite(data?.installed) ? `${data.installed} 齿` : "—";
}

function updateCurrent() {
  const { target, label } = progress(state);
  const { phase, plan, tasks } = state;
  $("now").textContent = phase === "done" || phase === "idle" ?
    `${plan.rows.length} 排 ${tasks.length} 齿 · 每齿 ${plan.routine.length} 步` : `${seat(target)} · ${label}`;
}

// Keep all rows available for inspection, but only update the step that just
// finished and its successor. A full cutter may contain over a thousand steps.
let signature;
let entries;
let lastCompleted = 0;
function buildGraph() {
  const { plan, tasks } = state;
  $("jump").hidden = tasks.length === 1;
  $("jump").innerHTML = '<option value="">定位齿座</option>' + plan.rows.map(row => {
    const options = tasks.map((job, i) => job.row === row ?
      `<option value="${i}">${seat(job)} · 刀齿 ${num(job.pick)}</option>` : "").join("");
    return `<optgroup label="第 ${row} 排">${options}</optgroup>`;
  }).join("");
  $("graph").innerHTML = tasks.map(({row,pick,place}, group) => {
    const nodes = plan.routine.map(({action,ms}) => {
      const text = labels[action] + (action === "wait" ? " " + ms / 1000 + "s" : "");
      return `<li data-title="${text}${action.startsWith("inspect") ? " · " + ms / 1000 + " s" : ""}">
        <div class="node">${icon(action, 19)}</div>
        <span>${text}</span><span class="description">${describe(action,pick,place,ms,tasks[group+1])}</span>
        <span class="detail caption">待执行</span><span class="detail duration">—</span>
      </li>`;
    }).join("");
    return `<section data-row="${row}" data-place="${place}">
      <h2><span>${row} 排 ${num(place)} 座<small>刀齿 ${num(pick)}</small></span><small class="description">仿真动作</small><small class="detail">状态</small><small class="detail">用时</small></h2>
      <ol>${nodes}</ol>
    </section>`;
  }).join("");
  entries = $("graph").querySelectorAll("li");
  entries.forEach((node, i) => { node.title = `${i+1} · ${node.dataset.title} · 待执行`; });
  lastCompleted = 0;
}

function follow() {
  const { phase } = state;
  $("follow").hidden = !$("jump").value || phase === "idle" || phase === "done";
  if ($("jump").value) return;
  if (phase === "idle") $("graph").scrollTo(0, 0);
  else entries[progress(state).index].scrollIntoView({block:"nearest", inline:"nearest"});
}

$("jump").addEventListener("change", () => {
  if ($("jump").value) {
    $("graph").children[Number($("jump").value)].scrollIntoView({block:"start", inline:"start"});
  }
  follow();
});
$("follow").addEventListener("click", () => {
  $("jump").value = "";
  follow();
  $("jump").focus();
});

function graph() {
  const { index, status } = progress(state);
  const { completed, plan, phase, finishedAt } = state;
  const key = JSON.stringify(plan);
  if (key !== signature || completed < lastCompleted) {
    signature = key;
    buildGraph();
  }
  for (let i = lastCompleted; i <= index; i++) {
    const node = entries[i];
    const done = i < completed;
    const current = !done && phase !== "idle";
    const caption = done ? "已完成" : current ? status : "待执行";
    const measured = done ? duration(finishedAt[i] - (finishedAt[i-1] ?? 0)) : "—";
    node.className = done ? "done" : current ? "current" : "";
    if (current) node.setAttribute("aria-current","step");
    else node.removeAttribute("aria-current");
    node.title = `${i+1} · ${node.dataset.title} · ${caption}${done ? " · " + measured : ""}`;
    if (done) node.querySelector(".node").innerHTML = icon("check", 19);
    node.querySelector(".caption").textContent = caption;
    const time = node.querySelector(".duration");
    time.textContent = measured;
    time.id = current ? "currentTime" : "";
  }
  lastCompleted = completed;
  follow();
}

window.addEventListener("message", ({ data }) => {
  if (data.type === "telemetry" && state) return telemetry(data);
  if (data.type !== "state") return;
  if (data.phase === "running" && !data.completed && state && !progress(state).active) $("jump").value = "";
  state = data;
  received = performance.now();
  const { phase, plan, completed, tcp } = state;
  const { total, status } = progress(state);
  $("app").dataset.phase = phase;
  $("app").classList.toggle("multiple", state.tasks.length > 1);
  $("phase").textContent = status;
  updateCurrent();
  $("notice").textContent = state.reason;
  $("notice").hidden = !state.reason;
  $("count").textContent = `已完成 ${completed} / ${total} 步`;
  $("meter").max = total;
  $("meter").value = completed;
  $("speed").textContent = `仿真 ${plan.speed}×`;
  $("tcp").textContent = tcp.connected ? "TCP 已连接" : tcp.listening ? "TCP 监听中" : "TCP 未连接";
  telemetry(state.telemetry);
  graph();
  clock();
});
vscode.postMessage({ type: "ready" });
