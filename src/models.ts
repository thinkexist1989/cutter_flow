import * as path from "node:path";
import * as vscode from "vscode";

export async function selectModel(): Promise<vscode.Uri | undefined> {
  const selected = await vscode.window.showOpenDialog({
    canSelectMany: false,
    canSelectFiles: true,
    canSelectFolders: false,
    openLabel: "打开模型",
    filters: {
      "3D Models": ["glb", "urdf"]
    }
  });
  return selected?.[0];
}

export async function sendModel(webview: vscode.Webview, extensionUri: vscode.Uri, selectedUri = vscode.Uri.joinPath(extensionUri, "models", "station", "station.urdf")): Promise<void> {
  const extension = path.extname(selectedUri.path).toLowerCase();
  if (extension !== ".urdf" && extension !== ".glb") {
    void vscode.window.showWarningMessage("请选择 .urdf 或 .glb 文件。");
    return;
  }

  const selectedDirUri = vscode.Uri.joinPath(selectedUri, "..");
  const packagesRootUri = vscode.Uri.joinPath(selectedDirUri, "..");
  ensureResourceRoot(webview, extension === ".glb" ? selectedDirUri : packagesRootUri);
  const model = {
    type: "loadModelUrl",
    fileName: path.basename(selectedUri.fsPath),
    url: webview.asWebviewUri(selectedUri).toString()
  };
  if (extension === ".glb") {
    await webview.postMessage(model);
    return;
  }

  const isBundledStation = selectedUri.toString() === vscode.Uri.joinPath(extensionUri, "models", "station", "station.urdf").toString();
  let stationConfig: unknown = null;
  const stationJsonUri = vscode.Uri.joinPath(selectedDirUri, "station.json");
  try {
    const raw = await vscode.workspace.fs.readFile(stationJsonUri);
    stationConfig = JSON.parse(new TextDecoder("utf-8").decode(raw));
  } catch {
    stationConfig = null;
  }

  let trajectories: unknown = null;
  const trajUri = vscode.Uri.joinPath(selectedDirUri, "trajectories.json");
  try {
    const raw = await vscode.workspace.fs.readFile(trajUri);
    trajectories = JSON.parse(new TextDecoder("utf-8").decode(raw));
  } catch {
    trajectories = null;
  }

  await webview.postMessage({
    ...model,
    stationGlbUrl: isBundledStation
      ? webview.asWebviewUri(vscode.Uri.joinPath(selectedDirUri, "station.glb")).toString()
      : undefined,
    workingPath: webview.asWebviewUri(selectedDirUri).toString() + "/",
    packagesPath: webview.asWebviewUri(packagesRootUri).toString(),
    stationConfig,
    trajectories
  });
}

function ensureResourceRoot(webview: vscode.Webview, dirUri: vscode.Uri): void {
  const currentRoots = webview.options.localResourceRoots ?? [];
  if (currentRoots.some((root) => root.scheme === dirUri.scheme && root.authority === dirUri.authority &&
    (dirUri.path === root.path || dirUri.path.startsWith(root.path.replace(/\/$/, "") + "/")))) {
    return;
  }

  webview.options = {
    ...webview.options,
    localResourceRoots: [...currentRoots, dirUri]
  };
}
