import { $, icon, labels, num, progress } from "./ui.js";

const vscode = acquireVsCodeApi();
const send = (type, data) => vscode.postMessage({ type, ...data });
const slots = Array.from({ length: 9 }, (_, i) => i + 1);
const rows = [1, 2, 3, 4, 5, 6];
const presets = [
  { label: "单排 9 齿", rows: [1] },
  { label: "三排 27 齿", rows: [1, 3, 5] },
  { label: "整盘 51 齿", rows }
];
const axes = ["导轨", "J1", "J2", "J3", "J4", "J5", "J6"];
const button = (action, symbol, title, extra = "") =>
  `<button data-action="${action}" aria-label="${title}" title="${title}" ${extra}>${icon(symbol)}</button>`;

$("app").innerHTML = `
<header>
  <div class="between brand">
    <h1 class="row"><span class="mark"></span>CutterFlow</h1>
    <div class="tools">
      ${button("load", "folder", "载入流程配置", 'id="load"')}
      ${button("save", "save", "保存流程配置")}
      <button data-action="export" title="生成仿真程序 .pgm" aria-label="生成仿真程序 .pgm">${icon("export")}<span>生成 PGM</span></button>
    </div>
  </div>
  <p>铰刀刀齿装配工艺包</p>
  <nav>
    <button data-tab="editor" aria-pressed="true">流程配置</button>
    <button data-tab="manual" aria-pressed="false">手动调试</button>
    ${button("monitor", "monitor", "显示装配流程")}
  </nav>
</header>
<div class="scroll">
  <fieldset id="editor">
    <section>
      <div class="between"><h2>装配范围</h2><strong id="scope"></strong></div>
      <div id="templates" role="group" aria-label="快速选择装配范围">
        ${presets.map(({label,rows}, i) => `<button data-action="template" data-preset="${i}"
          title="选择第 ${rows.join("、")} 排和全部刀齿">${label}</button>`).join("")}
      </div>
      <div id="rows" role="group" aria-label="按装配顺序选择刀盘排号">
        ${rows.map(id => `<button data-action="row" data-row="${id}">${id} 排<small></small></button>`).join("")}
      </div>
      <p id="order"></p>
      <p id="skipped" hidden></p>
    </section>
    <section>
      <div class="between"><h2>料架选齿</h2><button id="preset" class="link" data-action="preset">全部选取</button></div>
      <div id="rack"></div>
      <details id="mapping" open>
        <summary class="between caption"><strong id="jobCount"></strong><small>刀齿 → 齿座 ${icon("down",14)}</small></summary>
        <ol id="jobs"></ol>
      </details>
    </section>
    <section>
      <div class="between"><h2>单齿工序</h2><small id="stepCount"></small></div>
      <div id="routine"></div>
      <div class="row insertion">
        <select id="position" aria-label="插入等待的位置"></select>
        <button id="insert" data-action="insert" class="field">${icon("plus", 14)}添加等待</button>
      </div>
    </section>
  </fieldset>
  <div id="manual" hidden>
    <fieldset id="jog">
      <section>
        <div class="between"><h2>点动控制</h2><small>50 mm / 5°</small></div>
        ${axes.map((axis, i) => `<div class="jog">
          <label>${axis}</label>
          ${button("jog", "minus", axis + " 减", `data-axis="${axis} -"`)}
          <output id="axis${i}">—</output>
          ${button("jog", "plus", axis + " 加", `data-axis="${axis} +"`)}
        </div>`).join("")}
      </section>
      <section>
        <div class="between"><h2>夹具</h2><small id="gripState"></small></div>
        <div class="row pair">
          <button class="field" data-action="jog" data-axis="夹紧">${icon("grip")}夹紧</button>
          <button class="field" data-action="jog" data-axis="松开">${icon("release")}松开</button>
        </div>
      </section>
    </fieldset>
    <section>
      <div class="between"><h2>外部关节数据</h2><small id="port"></small></div>
      <p>监听时仅接收关节数据，暂停本地控制。</p>
      <button class="field" id="tcp" data-action="tcp"></button>
    </section>
  </div>
</div>
<footer>
  <p id="reason" role="alert" hidden></p>
  <div class="between summary">
    <span class="row"><span class="dot"></span><strong id="summary"></strong></span>
    <label>仿真倍率
      <select id="speed" aria-label="仿真倍率">${[0.5, 1, 2, 4].map(speed => `<option value="${speed}">${speed}×</option>`).join("")}</select>
    </label>
  </div>
  <div class="row runner">
    <button id="run" disabled>加载中</button>
    <button id="stop" class="field" data-action="stop">${icon("stop",14)}停止</button>
  </div>
  <div class="between utilities">
    <button id="reset" data-action="reset" title="将刀齿放回料架并恢复零位">${icon("reset")}工位复位</button>
    <button id="estop" data-action="estop">${icon("estop")}仿真急停</button>
  </div>
</footer>`;

let state;
let rendered;
let plan;
function edit(update) {
  const draft = structuredClone(plan);
  update(draft);
  const invalid = draft.rows.find(row => draft.jobs.every(job => job.place > state.capacities[row - 1]));
  if (invalid) {
    $("reason").textContent = `第 ${invalid} 排只有 8 个齿座，请先选 01 至 08 号座。`;
    $("reason").hidden = false;
    drawJobs();
    return;
  }
  plan = draft;
  renderPlan();
  send("configure", { plan });
}

function drawRows() {
  const { capacities } = state;
  const selected = plan.rows;
  for (const b of $("templates").children) {
    const matches = plan.jobs.length === 9 && presets[b.dataset.preset].rows.join() === selected.join();
    b.setAttribute("aria-pressed", matches);
  }
  for (const b of $("rows").children) {
    const id = Number(b.dataset.row);
    const on = selected.includes(id);
    b.setAttribute("aria-pressed", on);
    b.firstElementChild.textContent = `${capacities[id-1]} 座`;
    b.title = `${on ? "移除" : "添加"}第 ${id} 排 · ${capacities[id-1]} 个齿座`;
    b.disabled = on && selected.length === 1;
  }
  $("order").textContent = selected.length === 1 ? "可多选，按点击顺序逐排装配。" : `装配顺序　${selected.join(" → ")}`;
  const shorter = selected.filter(row => capacities[row-1] === 8);
  $("skipped").hidden = !shorter.length || !plan.jobs.some(job => job.place === 9);
  $("skipped").textContent = `第 ${shorter.join("、")} 排仅有 8 座，跳过 09 号座。`;
}

function drawJobs() {
  const { jobs } = plan;
  $("preset").textContent = jobs.length === 9 ? "保留首组" : "全选九齿";
  $("rack").innerHTML = slots.map(id => {
    const chosen = jobs.some(job => job.pick === id);
    return `<button data-action="tooth" data-id="${id}" aria-pressed="${chosen}"
       title="${chosen ? "移除" : "添加"}刀齿 ${num(id)}" ${chosen && jobs.length === 1 ? "disabled" : ""}>
       ${icon("tooth", 19)}${num(id)}</button>`;
  }).join("");
  $("jobCount").textContent = `单排顺序 · ${jobs.length} 组`;
  const compact = jobs.length > 3;
  if (compact !== ($("jobs").childElementCount > 3)) $("mapping").open = !compact;
  $("jobs").innerHTML = jobs.map((job, i) => {
    const select = (key, title) => `<select data-slot="${key}" aria-label="第 ${i+1} 组${title}" title="选择已使用的${title}会交换位置">
      ${slots.map(id => `<option value="${id}" ${job[key] === id ? "selected" : ""}>${num(id)}</option>`).join("")}
    </select>`;
    return `<li data-index="${i}">
      <small>${i + 1}</small>${select("pick", "刀齿")}${icon("right", 15)}${select("place", "齿座")}
      <div class="tools">
        ${button("up","up","上移",i === 0 ? "disabled" : "")}
        ${button("down","down","下移",i === jobs.length - 1 ? "disabled" : "")}
        ${button("remove","cross","删除此组",jobs.length === 1 ? "disabled" : "")}
      </div>
    </li>`;
  }).join("");
}

function drawRoutine() {
  const { routine } = plan;
  $("stepCount").textContent = `${routine.length} 步 / 组`;
  const optional = { approach: "inspectTooth", transfer: "inspectSeat" };
  const row = (action, i, ms) => {
    const inspection = action.startsWith("inspect");
    const name = labels[action];
    const time = ms ? `<label><input data-ms="${i}" type="number" value="${ms / 1000}" min="0.1" max="60" step="0.001"
      aria-label="${name}秒数" title="0.1 至 60 秒" required> s</label>` : "";
    const toggle = inspection ? `<input type="checkbox" aria-label="启用${name}" data-inspection="${action}"
      ${i >= 0 ? "checked" : routine.length >= 24 ? "disabled" : ""}>` : "";
    return `<div class="op ${i < 0 ? "skipped" : ""}" data-index="${i}">
      ${icon(action)}<span>${name}</span>${time}${toggle}
      ${action === "wait" ? button("removeWait","cross","移除等待") : ""}
    </div>`;
  };
  $("routine").innerHTML = routine.map(({action,ms}, i) => {
    const option = optional[action];
    const missing = option && !routine.some(item => item.action === option);
    return row(action, i, ms) + (missing ? row(option, -1) : "");
  }).join("");
  const position = $("position").value;
  $("position").innerHTML = routine.map(({action},i) =>
    `<option value="${i}">${i+1}. ${labels[action]}后</option>`).join("");
  $("position").value = position && Number(position) < routine.length ? position : "0";
  $("insert").disabled = routine.length >= 24;
}

function renderPlan() {
  const key = JSON.stringify(plan);
  if (rendered === key) return;
  rendered = key;
  drawRows();
  drawJobs();
  drawRoutine();
  $("speed").value = plan.speed;
}

function manual(data) {
  axes.forEach((_, i) => {
    const reading = i ? data?.jointsDeg[i-1] : data?.railMm;
    $("axis" + i).textContent = Number.isFinite(reading) ? reading.toFixed(2) + (i ? "°" : " mm") : "—";
  });
  $("gripState").textContent = !data ? "—" : data.gripperOpen ? "松开" : "夹紧";
}

function update() {
  const { phase, model, tcp, completed, reason } = state;
  const { active, status, total, job } = progress(state);
  const locked = phase === "estop";
  const ready = model === "station";
  $("app").dataset.phase = phase;
  $("scope").textContent = `${state.plan.rows.length} 排 · ${state.tasks.length} 齿`;
  for (const b of $("rows").children) b.classList.toggle("executing", active && Number(b.dataset.row) === job.row);
  for (const b of $("rack").children) b.classList.toggle("executing", active && Number(b.dataset.id) === job.pick);
  $("editor").disabled = $("speed").disabled = $("load").disabled = active || locked;
  $("jog").disabled = active || locked || !ready || tcp.active;
  $("tcp").disabled = active || locked || (model !== "file" && !ready);
  $("port").textContent = "TCP " + tcp.port;
  $("tcp").textContent = tcp.active ? "停止监听" : "开启监听";
  $("summary").textContent = status + (ready && !locked && !tcp.active ?
    (active ? ` · 第 ${completed + 1} / ${total} 步` : ` · ${total} 步`) : "");
  $("reason").hidden = !(reason || locked || tcp.active);
  $("reason").textContent = locked ? "仿真已锁定，请复位工位。" : tcp.active ? "请在手动调试中停止监听后再运行。" : reason;
  $("stop").disabled = !active;
  $("reset").disabled = active || tcp.active || (!ready && !locked);
  $("estop").disabled = locked || !ready;
  const run = $("run");
  run.disabled = locked || model === "loading" || tcp.active;
  const [action, symbol, title] =
    model === "closed" ? ["open", "cube", "打开工位"] :
    model === "loading" ? ["station", "cube", "加载中"] :
    !ready ? ["station", "cube", "加载工位"] :
    phase === "running" ? ["pause", "pause", "暂停"] :
    phase === "paused" ? ["resume", "play", "继续运行"] :
    ["start", "play", ["stopped","done","error"].includes(phase) ? "重新运行" : "开始运行"];
  run.dataset.action = action;
  run.innerHTML = icon(symbol,15) + title;
  manual(state.telemetry);
}

function toggleTooth(plan, pick) {
  const index = plan.jobs.findIndex(item => item.pick === pick);
  if (index >= 0) {
    if (plan.jobs.length > 1) plan.jobs.splice(index, 1);
    return;
  }
  const place = [pick, ...slots].find(id => !plan.jobs.some(item => item.place === id));
  plan.jobs.push({pick, place});
}

$("app").addEventListener("click", event => {
  const b = event.target.closest("button");
  if (!state || !b || b.disabled) return;
  if (b.dataset.tab) {
    for (const tab of document.querySelectorAll("[data-tab]")) {
      const selected = b === tab;
      tab.setAttribute("aria-pressed", selected);
      $(tab.dataset.tab).hidden = !selected;
    }
    return;
  }
  const action = b.dataset.action;
  const i = Number(b.closest("[data-index]")?.dataset.index);
  switch(action) {
    case "template": return edit(p => {
      p.rows = [...presets[b.dataset.preset].rows];
      for (const id of slots) if (!p.jobs.some(job => job.pick === id)) toggleTooth(p,id);
    });
    case "row": return edit(p => {
      const id = Number(b.dataset.row);
      if (!p.rows.includes(id)) p.rows.push(id);
      else if (p.rows.length > 1) p.rows.splice(p.rows.indexOf(id), 1);
    });
    case "tooth": return edit(p => toggleTooth(p, Number(b.dataset.id)));
    case "preset": return edit(p => {
      if (p.jobs.length === 9) p.jobs = p.jobs.slice(0,1);
      else for (const id of slots) if (!p.jobs.some(job => job.pick === id)) toggleTooth(p,id);
    });
    case "up":
    case "down": return edit(p => {
      const to = i + (action === "up" ? -1 : 1);
      p.jobs.splice(to, 0, p.jobs.splice(i, 1)[0]);
    });
    case "remove": return edit(p => p.jobs.splice(i, 1));
    case "insert": return edit(p => p.routine.splice(Number($("position").value) + 1, 0, {action:"wait", ms:1000}));
    case "removeWait": return edit(p => p.routine.splice(i, 1));
    case "jog": return send("manual", { action: b.dataset.axis });
    default: send(action);
  }
});

$("editor").addEventListener("change", event => {
  const input = event.target;
  const { slot, ms, inspection } = input.dataset;
  if (slot) {
    const i = Number(input.closest("li").dataset.index);
    const id = Number(input.value);
    edit(({jobs}) => {
      const other = jobs.find(job => job[slot] === id);
      if (other) other[slot] = jobs[i][slot];
      jobs[i][slot] = id;
    });
  } else if (ms !== undefined) {
    if (!input.checkValidity()) {
      input.value = plan.routine[ms].ms / 1000;
      $("reason").hidden = false;
      $("reason").textContent = "时间应为 0.1 至 60 秒，已恢复原值。";
      return;
    }
    edit(p => { p.routine[ms].ms = Math.round(Number(input.value) * 1000); });
  } else if (inspection) {
    edit(({routine}) => {
      if (!input.checked) routine.splice(routine.findIndex(item => item.action === inspection), 1);
      else {
        const parent = inspection === "inspectTooth" ? "approach" : "transfer";
        routine.splice(routine.findIndex(item => item.action === parent) + 1, 0, {action: inspection, ms:700});
      }
    });
  }
});
$("speed").addEventListener("change", () => edit(p => {p.speed = Number($("speed").value);}));
window.addEventListener("message", ({data}) => {
  if (data.type === "telemetry") return manual(data);
  if (data.type !== "state") return;
  state = data;
  plan = data.plan;
  renderPlan();
  update();
});
send("ready");
