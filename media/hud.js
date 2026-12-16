import { $, icon, labels, num, progress } from "./ui.js";

$("stationButton").innerHTML = icon("cube", 18) + "<span>加载工位</span>";
$("openButton").innerHTML = icon("folder", 18) + "<span>打开模型</span>";

window.addEventListener("message", ({data: state}) => {
  if (state.type !== "state") return;
  const { total, index, job, step, status } = progress(state);
  const hud = $("hud");
  hud.hidden = state.model !== "station";
  hud.dataset.phase = state.phase;
  const subtitle = state.phase === "idle" || state.phase === "done"
    ? `EFORT ER155 · ${state.plan.jobs.length} 颗刀齿`
    : `刀齿 ${num(job.pick)} → 齿座 ${num(job.place)}`;
  hud.innerHTML = `<span class="dot"></span><strong>${status}</strong>
    ${state.phase !== "idle" && state.phase !== "done" ? `<span>${labels[step.action]}</span><small>第 ${index + 1} / ${total} 步</small>` : ""}
    <span class="hud-detail">${subtitle}</span>`;
});
