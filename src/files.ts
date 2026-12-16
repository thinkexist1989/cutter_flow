import * as vscode from "vscode";
import { parsePlan, Plan, program } from "./flow";

const pattern = "**/*.{cutterflow.json,pgm}";

export class ProcessFiles implements vscode.TreeDataProvider<vscode.Uri> {
  private readonly changes = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changes.event;

  constructor(context: vscode.ExtensionContext) {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern, false, true, false);
    const refresh = () => this.changes.fire();
    context.subscriptions.push(this.changes, watcher, watcher.onDidCreate(refresh), watcher.onDidDelete(refresh),
      vscode.workspace.onDidChangeWorkspaceFolders(refresh),
      vscode.window.registerTreeDataProvider("cutterflow.files", this));
  }

  async getChildren() {
    const files = await vscode.workspace.findFiles(pattern, "**/{node_modules,.git,out}/**");
    return files.sort((a, b) => a.path.localeCompare(b.path));
  }

  getTreeItem(uri: vscode.Uri) {
    const item = new vscode.TreeItem(uri);
    item.contextValue = uri.path.endsWith(".pgm") ? "cutterflow.program" : "cutterflow.config";
    item.description = true;
    item.iconPath = new vscode.ThemeIcon(item.contextValue === "cutterflow.program" ? "file-code" : "settings");
    item.command = { command: "vscode.open", title: "查看工艺文件", arguments: [uri] };
    return item;
  }
}

export async function loadPlan(uri?: vscode.Uri) {
  if (!uri) {
    const result = await vscode.window.showOpenDialog({
      canSelectMany: false, openLabel: "载入流程", filters: { "CutterFlow 配置": ["json"] }
    });
    if (!result) return;
    uri = result[0];
  }
  const document = await vscode.workspace.openTextDocument(uri);
  return parsePlan(JSON.parse(document.getText()));
}

export async function savePlan(plan: Plan, exportProgram: boolean) {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  const suffix = exportProgram ? "pgm" : "cutterflow.json";
  const target = await vscode.window.showSaveDialog({
    defaultUri: root && vscode.Uri.joinPath(root, "assembly." + suffix),
    filters: exportProgram ? { "仿真程序": ["pgm"] } : { "CutterFlow 配置": ["json"] },
    saveLabel: exportProgram ? "生成程序" : "保存流程"
  });
  if (!target) return;
  if (!target.path.toLowerCase().endsWith("." + suffix)) throw new Error(`请使用 .${suffix} 文件名`);
  if (vscode.workspace.textDocuments.some(doc => doc.isDirty && doc.uri.toString() === target.toString())) {
    throw new Error("目标文件有未保存的修改，请先保存或选择其他文件名");
  }
  const text = exportProgram ? program(plan) : JSON.stringify(plan, null, 2) + "\n";
  await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(text));
  if (vscode.workspace.getWorkspaceFolder(target)) {
    await vscode.commands.executeCommand("revealInExplorer", target);
  }
  const view = "查看文件";
  if (await vscode.window.showInformationMessage(`已保存 ${vscode.workspace.asRelativePath(target)}`, view) === view) {
    await vscode.commands.executeCommand("vscode.open", target);
  }
}
