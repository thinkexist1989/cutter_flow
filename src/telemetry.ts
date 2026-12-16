import * as net from "node:net";
import * as vscode from "vscode";

// Optional, inbound-only joint stream. Ignore frames from superseded sockets.
export class JointStream {
  private server?: net.Server;
  private client?: net.Socket;

  constructor(private changed: () => void, private receive: (angles: Record<string, number>) => void) {}

  get state() {
    const config = vscode.workspace.getConfiguration("cutterflow").inspect<number>("tcpPort");
    const legacyPort = vscode.workspace.getConfiguration("threeModelViewer").get<number>("tcpPort");
    const port = config?.workspaceValue ?? config?.globalValue ?? legacyPort ?? 50051;
    return { port, active: !!this.server, listening: !!this.server?.listening, connected: !!this.client };
  }

  start() {
    if (this.server) return;
    const { port } = this.state;
    const server = this.server = net.createServer(socket => {
      this.client?.destroy();
      this.client = socket;
      this.changed();
      let buffer = "";
      socket.on("data", data => {
        if (socket !== this.client) return;
        buffer += data.toString();
        if (buffer.length > 262144) return socket.destroy();
        const lines = buffer.split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          try {
            const angles = JSON.parse(line);
            if (angles && typeof angles === "object" && !Array.isArray(angles) &&
                Object.values(angles).every(Number.isFinite)) this.receive(angles);
          } catch { /* Ignore incomplete or malformed joint data. */ }
        }
      });
      socket.on("error", () => socket.destroy());
      socket.on("close", () => {
        if (socket !== this.client) return;
        this.client = undefined;
        this.changed();
      });
    });
    server.on("error", error => {
      if (this.server !== server) return;
      this.dispose();
      void vscode.window.showWarningMessage(`TCP ${port} · ${error.message}`);
    });
    try {
      server.listen(port, "0.0.0.0", this.changed);
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.changed();
  }

  dispose() {
    this.client?.destroy();
    this.client = undefined;
    this.server?.close();
    this.server = undefined;
    this.changed();
  }
}
