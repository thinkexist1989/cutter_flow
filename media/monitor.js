import { $, icon, labels, num, progress } from "./ui.js";

const vscode = acquireVsCodeApi();
$("app").innerHTML = `
  <header class="between">
    <div class="row"><span class="dot"></span><h1 id="phase"></h1><span id="now" aria-live="polite"></span></div>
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

function describe(action, pick, place, ms) {
  switch (action) {
    case "approach": return `移至料架 ${num(pick)} 号取料点上方`;
    case "inspectTooth": return `模拟识别 ${num(pick)} 号刀齿 · ${ms / 1000} s`;
    case "grip": return `下降，夹紧并提起 ${num(pick)} 号刀齿`;
    case "transfer": return `将刀齿移至 ${num(place)} 号齿座前方`;
    case "inspectSeat": return `模拟定位 ${num(place)} 号齿座 · ${ms / 1000} s`;
    case "assemble": return `沿示教轨迹进入 ${num(place)} 号装配点`;
    case "release": return "松开夹爪，退出装配点";
    case "home": return "机械臂与导轨返回零位";
    case "wait": return "保持当前位置和夹爪状态";
  }
}

function telemetry(data) {
  $("joints").hidden = !data;
  data?.jointsDeg.forEach((angle, i) => {
    $("deg" + i).textContent = angle.toFixed(2) + "°";
    $("needle" + i).setAttribute("transform", `rotate(${angle} 18 18)`);
  });
  $("rail").textContent = data ? data.railMm.toFixed(1) + " mm" : "—";
  $("grip").textContent = data ? (data.gripperOpen ? "松开" : "夹紧") : "—";
  $("tooth").textContent = !data ? "—" : data.carried ? "刀齿 " + num(data.carried) : "无";
}

let signature;
function graph() {
  const { count, index, active, status } = progress(state);
  const { completed, plan, phase, finishedAt } = state;
  const key = JSON.stringify([plan, completed, phase]);
  if (key === signature) return;
  signature = key;
  $("graph").innerHTML = plan.jobs.map(({pick, place}, group) => {
    const nodes = plan.routine.map(({action,ms}, offset) => {
      const i = group * count + offset;
      const done = i < completed;
      const current = !done && index === i && (active || phase === "error" || phase === "estop" || phase === "stopped");
      const caption = done ? "已完成" : current ? status : "待执行";
      const measured = done ? duration(finishedAt[i] - (finishedAt[i-1] ?? 0)) : "—";
      const text = labels[action] + (action === "wait" ? " " + ms / 1000 + "s" : "");
      return `<li class="${done ? "done" : current ? "current" : ""}" ${current ? 'aria-current="step"' : ""}
        title="${i+1} · ${text}${action.startsWith("inspect") ? " · " + ms / 1000 + " s" : ""} · ${caption}${done ? " · " + measured : ""}">
        <div class="node">${icon(done ? "check" : action, 19)}</div>
        <span>${text}</span><span class="description">${describe(action,pick,place,ms)}</span><span class="detail">${caption}</span>
        <span class="detail" ${current ? 'id="currentTime"' : ""}>${measured}</span>
      </li>`;
    }).join("");
    return `<section>
      <h2><span>刀齿 ${num(pick)}<small>齿座 ${num(place)}</small></span><small class="description">仿真动作</small><small class="detail">状态</small><small class="detail">用时</small></h2>
      <ol>${nodes}</ol>
    </section>`;
  }).join("");
  const target = $("graph").querySelector(".current");
  if (target) target.scrollIntoView({ block: "nearest", inline: "nearest" });
  else if (phase === "idle") $("graph").scrollTo(0, 0);
}

window.addEventListener("message", ({ data }) => {
  if (data.type === "telemetry") return telemetry(data);
  if (data.type !== "state") return;
  state = data;
  received = performance.now();
  const { phase, plan, completed, tcp } = state;
  const { total, status, job, step } = progress(state);
  $("app").dataset.phase = phase;
  $("app").classList.toggle("multiple", plan.jobs.length > 1);
  $("phase").textContent = status;
  $("now").textContent = phase === "done" || phase === "idle" ?
    `${plan.jobs.length} 组装配 · 每组 ${plan.routine.length} 步` : `刀齿 ${num(job.pick)} · ${labels[step.action]}`;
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
