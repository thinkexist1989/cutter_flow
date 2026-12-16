import * as vscode from "vscode";
import { randomBytes } from "node:crypto";

export function html(id: "viewer" | "controls" | "monitor", webview: vscode.Webview, root: vscode.Uri) {
  const nonce = randomBytes(18).toString("base64");
  const resource = (...path: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(root, ...path)).toString();
  const media = (file: string) => resource("media", file);
  const modules = (...parts: string[]) => resource("node_modules", ...parts);
  const viewer = id === "viewer";
  const source = webview.cspSource;
  const policy = `default-src 'none'; style-src ${source}; script-src 'nonce-${nonce}'; img-src ${source} blob: data:; connect-src ${source} blob: data:;`;
  const addons = modules("three", "examples", "jsm") + "/";
  const imports = {
    "three": modules("three", "build", "three.module.js"),
    "three/addons/": addons, "three/examples/jsm/": addons,
    "urdf-loader": modules("urdf-loader", "src", "URDFLoader.js"),
    "three-viewport-gizmo": modules("three-viewport-gizmo", "dist", "three-viewport-gizmo.js")
  };
  const script = (file: string) => `<script nonce="${nonce}" type="module" src="${media(file)}"></script>`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>CutterFlow · 铰刀刀齿装配工艺包</title>
  <link rel="stylesheet" href="${media("base.css")}">
  <link rel="stylesheet" href="${media(viewer ? "webview.css" : id + ".css")}">
</head>
<body class="${id}">
  ${viewer ? `
    <main id="viewer" aria-label="三维仿真工位">
      <div id="hud" class="glass" role="status" hidden></div>
      <div class="glass models">
        <button id="stationButton" title="重新加载工位" aria-label="重新加载工位"></button>
        <button id="openButton" title="打开 GLB 或 URDF 模型" aria-label="打开模型"></button>
      </div>
      <span class="glass" id="status" role="status">正在加载装配工位…</span>
    </main>
    <script nonce="${nonce}" type="importmap">${JSON.stringify({ imports })}</script>
    ${script("hud.js")}${script("webview.js")}` : `
    <main id="app" aria-label="${id === "controls" ? "工艺配置" : "装配流程"}"></main>
    ${script(id + ".js")}`}
</body>
</html>`;
}
