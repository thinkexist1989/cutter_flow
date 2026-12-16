import * as vscode from "vscode";
import { initialPlan, parsePlan, Plan, Runner } from "./flow";
import { loadPlan, ProcessFiles, savePlan } from "./files";
import { sendModel, selectModel } from "./models";
import { JointStream } from "./telemetry";
import { html } from "./views";

type View = "controls" | "monitor" | "viewer";
type Model = "closed" | "loading" | "station" | "file" | "error";
type ViewerEvent =
  | { type: "viewerReady" | "requestOpenModel" | "requestLoadStation" }
  | { type: "modelState"; state: Exclude<Model, "closed">; message?: string }
  | { type: "stepDone"; runId: number; index: number; error?: string }
  | { type: "telemetry"; railMm: number; jointsDeg: number[]; gripperOpen: boolean; carried: number | null;
      cutterDeg: number; indexing: boolean; installed: number };
type ControlEvent =
  | { type: "open" | "monitor" | "load" | "save" | "export" | "station" | "tcp" }
  | { type: "start" | "pause" | "resume" | "stop" | "reset" | "estop" }
  | { type: "configure"; plan: unknown }
  | { type: "manual"; action: string };
const focus = (view: string) => vscode.commands.executeCommand(`cutterflow.${view}.focus`, { preserveFocus: true });

export function activate(context: vscode.ExtensionContext) {
  const clients = new Map<View, vscode.Webview>();
  let panel: vscode.WebviewPanel | undefined;
  let model: Model = "closed";
  let selected: vscode.Uri | undefined;
  let telemetry: Extract<ViewerEvent, { type: "telemetry" }> | undefined;
  const stored = context.workspaceState.get("plan");
  let plan = initialPlan();
  if (stored) {
    try { plan = parsePlan(stored); } catch { /* obsolete workspace data */ }
  }
  const stream = new JointStream(sync, angles => {
    if (!runner.active && !runner.locked) void panel?.webview.postMessage({ type: "jointAngles", angles, source: "tcp" });
  });
  const runner = new Runner(plan, message => {
    const delivered = panel?.webview.postMessage(message);
    if (message.type === "step" && delivered) {
      const failed = () => {
        runner.acknowledge(message.runId, message.index, "三维工位未响应，请重新打开工位");
        sync();
      };
      void delivered.then(ok => { if (!ok) failed(); }, failed);
    }
  });

  function snapshot() {
    return { type: "state", ...runner.state, model, tcp: stream.state, telemetry };
  }

  function sync() {
    const state = snapshot();
    for (const client of clients.values()) void client.postMessage(state);
  }

  function guard(task: () => Promise<unknown>) {
    return task().catch(error => {
      void vscode.window.showErrorMessage(`CutterFlow · ${error instanceof Error ? error.message : error}`);
      sync();
    });
  }

  async function configure(next: Plan) {
    if (runner.active || runner.locked) throw new Error("请先停止流程或解除急停");
    runner.configure(next);
    sync();
    await context.workspaceState.update("plan", next);
  }

  async function load(uri?: vscode.Uri) {
    const next = await loadPlan(uri);
    if (!next) return;
    await configure(next);
    await open();
  }

  function showViewer() {
    if (panel) {
      panel.reveal(panel.viewColumn, true);
      return panel;
    }
    model = "loading";
    selected = undefined;
    const editor = panel = vscode.window.createWebviewPanel(
      "cutterflow.viewer", "铰刀刀齿装配工艺包", vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [context.extensionUri] }
    );
    editor.iconPath = vscode.Uri.joinPath(context.extensionUri, "media", "cutter.svg");
    bind("viewer", editor);
    editor.onDidChangeViewState(() => {
      if (!editor.visible) runner.pause("三维视图已隐藏");
      sync();
    });
    editor.onDidDispose(() => {
      panel = undefined;
      runner.stop("stopped", "三维工位已关闭");
      telemetry = undefined;
      model = "closed";
      stream.dispose();
    });
    sync();
    return editor;
  }

  async function open() {
    showViewer();
    await vscode.commands.executeCommand("setContext", "cutterflow.opened", true);
    await focus("files");
    await focus("monitor");
    await focus("controls");
  }

  async function loadModel(editor: vscode.Webview) {
    telemetry = undefined;
    model = "loading";
    sync();
    await sendModel(editor, context.extensionUri, selected);
  }

  async function fromViewer(webview: vscode.Webview, message: ViewerEvent) {
    switch (message.type) {
      case "viewerReady":
        runner.stop("stopped", "三维视图已重新加载");
        return loadModel(webview);
      case "requestOpenModel":
      case "requestLoadStation": {
        if (runner.active || runner.locked) return;
        const file = message.type === "requestOpenModel" ? await selectModel() : undefined;
        if ((!file && message.type === "requestOpenModel") || runner.active || runner.locked || panel?.webview !== webview) return;
        selected = file;
        return loadModel(webview);
      }
      case "modelState":
        if (message.state === "loading" || message.state === "error") {
          runner.stop("stopped", "三维工位已切换");
          telemetry = undefined;
        }
        model = message.state;
        if (model === "station") {
          if (runner.locked) runner.stop("estop");
          else runner.configure(runner.state.plan);
        }
        break;
      case "telemetry": {
        if (model !== "station") return;
        const indexingChanged = telemetry?.indexing !== message.indexing;
        telemetry = message;
        // Keep the HUD in sync with indexing inside an approach/home step
        // without echoing the entire state back on every joint sample.
        if (indexingChanged) void webview.postMessage(snapshot());
        for (const [id, client] of clients) {
          if (id !== "viewer") void client.postMessage(message);
        }
        return;
      }
      case "stepDone":
        runner.acknowledge(message.runId, message.index, message.error);
        break;
      default: return;
    }
    sync();
  }

  async function control(message: ControlEvent) {
    switch (message.type) {
      case "open": return open();
      case "monitor": return focus("monitor");
      case "configure": return configure(parsePlan(message.plan));
      case "load": return load();
      case "save":
      case "export": return savePlan(runner.state.plan, message.type === "export");
      case "station":
        if (runner.active || runner.locked) return;
        if (!panel) return open();
        selected = undefined;
        showViewer();
        return loadModel(panel.webview);
      case "start":
      case "resume":
        if (model !== "station" || !panel || runner.locked || stream.state.active) return;
        showViewer();
        void focus("monitor");
        if (message.type === "start") runner.start();
        else runner.resume();
        break;
      case "pause": runner.pause(); break;
      case "stop": runner.stop(); break;
      case "estop":
        runner.stop("estop");
        stream.dispose();
        break;
      case "reset":
        if (stream.state.active) return;
        runner.reset();
        break;
      case "manual":
        if (model === "station" && !runner.locked && !runner.active && !stream.state.active) {
          void panel?.webview.postMessage({ type: "manual", action: message.action });
        }
        return;
      case "tcp":
        if (stream.state.active) stream.dispose();
        else if (!runner.active && !runner.locked && panel) stream.start();
        return;
      default: return;
    }
    sync();
  }

  function bind(id: View, view: vscode.WebviewView | vscode.WebviewPanel) {
    const webview = view.webview;
    clients.set(id, webview);
    const listener = webview.onDidReceiveMessage(message => {
      if (message?.type === "ready") return webview.postMessage(snapshot());
      if (id === "viewer") return guard(() => fromViewer(webview, message));
      if (id === "controls") return guard(() => control(message));
    });
    view.onDidDispose(() => {
      listener.dispose();
      if (clients.get(id) === webview) clients.delete(id);
    });
    webview.html = html(id, webview, context.extensionUri);
  }

  for (const id of ["monitor", "controls"] as const) {
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(`cutterflow.${id}`, {
      resolveWebviewView(view) {
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")] };
        bind(id, view);
        view.onDidChangeVisibility(() => { if (view.visible) sync(); });
      }
    }, { webviewOptions: { retainContextWhenHidden: true } }));
  }
  new ProcessFiles(context);
  const command = (name: string, task: (uri?: vscode.Uri) => PromiseLike<unknown>) =>
    vscode.commands.registerCommand("cutterflow." + name, (uri?: vscode.Uri) => guard(async () => task(uri)));
  context.subscriptions.push(
    command("open", open), command("load", load),
    command("save", () => savePlan(runner.state.plan, false)),
    command("export", () => savePlan(runner.state.plan, true)),
    command("showMonitor", () => focus("monitor")),
    command("showControls", () => focus("controls")),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration("cutterflow.tcpPort")) {
        const restart = stream.state.active;
        stream.dispose();
        if (restart) stream.start();
      }
    }),
    { dispose: () => { clients.clear(); stream.dispose(); panel?.dispose(); } }
  );
}
