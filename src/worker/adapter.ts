// The worker's view of Orca: the host API it was granted, plus Orca's own CLI for what the host API leaves out.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** The `orca` object Orca passes to the worker's activate(). Only what this plugin uses. */
export interface OrcaWorker {
  api: { major: number; minor: number };
  host: { call<T = unknown>(method: string, params?: unknown, options?: { signal?: AbortSignal }): Promise<T>; has(method: string): boolean };
  events: { on(event: string, handler: (payload: any) => unknown): { dispose(): void } };
  hooks: { on(hook: string, handler: (event: any, next: (event: any) => unknown) => unknown): { dispose(): void } };
  panels: { handle(name: string, handler: (input: any, context?: unknown) => unknown): { dispose(): void }; post(name: string, data: unknown, options?: unknown): void };
  storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> };
  log(message: string): void;
}

export interface WorkspaceRow {
  id: string;
  kind: "worktree" | "folder";
  name: string;
  path: string;
}

export interface AgentRow {
  terminalId: string;
  title: string | null;
  agent: string | null;
  state: string;
  workspaceId: string | null;
  sessionId: string | null;
  at: number;
}

/** The handle Orca gives a chat: `structured-agent-session-<Orca session id>`. */
export const CHAT_HANDLE_PREFIX = "structured-agent-session-";

export const isChatHandle = (handle: string | null | undefined): boolean => !!handle && handle.startsWith(CHAT_HANDLE_PREFIX);

export const chatSessionId = (handle: string): string => handle.slice(CHAT_HANDLE_PREFIX.length);

/** A chat's handle from the pane key of its status events (`<handle>:<pane>`). */
export function chatHandleFromPaneKey(paneKey: string | null | undefined): string | null {
  if (!paneKey || !paneKey.startsWith(CHAT_HANDLE_PREFIX)) return null;
  const at = paneKey.indexOf(":");
  return at < 0 ? paneKey : paneKey.slice(0, at);
}

/** Where the `orca` CLI is: the worker inherits Orca's own variables; the app's bundle is the fallback. */
function findCli(env: NodeJS.ProcessEnv): string {
  for (const candidate of [env.ORCA_CLI_COMMAND, env.ORCA_CLI_BIN_DIR ? join(env.ORCA_CLI_BIN_DIR, "orca") : null, "/Applications/Orca.app/Contents/Resources/bin/orca"]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return "orca";
}

const CLI = findCli(process.env);

export class OrcaAdapter {
  /** Agents by handle, kept from agent.status.changed. */
  readonly agents = new Map<string, AgentRow>();
  /** The quiet terminal each workspace's mail to chats is sent from. */
  private readonly senders = new Map<string, string>();

  constructor(private readonly orca: OrcaWorker) {}

  /** The terminal or chat a status event is about: chats come with a pane key only. */
  static handleOf(payload: { terminalId?: string | null; paneKey?: string | null }): string | null {
    return payload.terminalId ?? chatHandleFromPaneKey(payload.paneKey);
  }

  noteStatus(payload: { terminalId: string; title?: string | null; state: string; workspaceId?: string | null; sessionId?: string | null }): void {
    const handle = payload.terminalId;
    const was = this.agents.get(handle);
    this.agents.set(handle, {
      terminalId: handle,
      title: payload.title ?? was?.title ?? null,
      agent: was?.agent ?? null,
      state: payload.state,
      workspaceId: payload.workspaceId ?? was?.workspaceId ?? null,
      sessionId: payload.sessionId ?? was?.sessionId ?? null,
      at: Date.now(),
    });
  }

  async listWorkspaces(): Promise<WorkspaceRow[]> {
    const result = await this.orca.host.call<{ workspaces?: WorkspaceRow[] }>("workspace.list", {}).catch(() => null);
    return result?.workspaces ?? [];
  }

  async focusedWorkspace(): Promise<{ workspaceId?: string | null; displayName?: string } | null> {
    return this.orca.host.call<{ workspaceId?: string | null; displayName?: string } | null>("workspace.readContext", {}).catch(() => null);
  }

  /** The last lines of a terminal's screen. */
  async readTerminal(terminalId: string, maxLines = 80): Promise<string[]> {
    const result = await this.orca.host.call<{ lines?: string[] }>("terminal.read", { terminalId, maxLines }).catch(() => null);
    return result?.lines ?? [];
  }

  /** Runs an Orca CLI command with `--json` and returns its result. */
  runCli<T>(args: string[], timeoutMs = 30_000): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      execFile(CLI, [...args, "--json"], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
        if (error) return reject(new Error(`${args.join(" ")}: ${String(stderr || error.message).slice(0, 400)}`));
        try {
          const parsed = JSON.parse(stdout) as { ok?: boolean; result?: T; error?: { message?: string } };
          if (parsed && typeof parsed === "object" && "ok" in parsed) {
            if (parsed.ok === false) return reject(new Error(parsed.error?.message ?? "Orca command failed"));
            return resolve(parsed.result as T);
          }
          resolve(parsed as T);
        } catch {
          reject(new Error(`${args.join(" ")}: Orca returned no JSON`));
        }
      });
    });
  }

  /** The terminal mail to chats in a workspace comes from, made when there is none. */
  private async sender(workspaceId: string): Promise<string> {
    const known = this.senders.get(workspaceId);
    if (known) return known;
    const created = await this.runCli<{ terminal?: { handle?: string } }>(["terminal", "create", "--worktree", workspaceId, "--title", "Roles", "--command", "printf 'Roles: this terminal carries the plugin''s mail to chats. Keep it open.\\n'; exec tail -f /dev/null"], 60_000);
    const handle = created?.terminal?.handle;
    if (!handle) throw new Error("Orca created no sender terminal.");
    this.senders.set(workspaceId, handle);
    return handle;
  }

  /** Sends text to a chat as Orca mail: an idle chat gets it as its next message, a busy one when its turn ends. */
  async mail(chatHandle: string, subject: string, body: string): Promise<boolean> {
    const workspaceId = this.agents.get(chatHandle)?.workspaceId ?? null;
    if (!workspaceId) return false;
    const from = await this.sender(workspaceId);
    await this.runCli(["orchestration", "send", "--from", from, "--to", `orca_session_id:${chatSessionId(chatHandle)}`, "--subject", subject.slice(0, 80), "--body", body], 30_000);
    return true;
  }
}
