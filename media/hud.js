import { $, icon, progress, seat } from "./ui.js";

$("stationButton").innerHTML = icon("cube", 18) + "<span>加载工位</span>";
$("openButton").innerHTML = icon("folder", 18) + "<span>打开模型</span>";

window.addEventListener("message", ({data: state}) => {
  if (state.type !== "state") return;
  const { total, index, target, label, status } = progress(state);
  const hud = $("hud");
  hud.hidden = state.model !== "station";
  hud.dataset.phase = state.phase;
  const subtitle = state.phase === "idle" || state.phase === "done"
    ? `EFORT ER155 · ${state.plan.rows.length} 排 ${state.tasks.length} 齿`
    : seat(target);
  hud.innerHTML = `<span class="dot"></span><strong>${status}</strong>
    ${state.phase !== "idle" && state.phase !== "done" ? `<span>${label}</span><small>第 ${index + 1} / ${total} 步</small>` : ""}
    <span class="hud-detail">${subtitle}</span>`;
});
