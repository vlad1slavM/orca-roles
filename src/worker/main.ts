// The plugin's worker: every chat of a roles workspace becomes its lead (it gets the roles and the rules by mail),
// and every agent launch is recorded with its context, so the panel can show who worked on what and what came back.
// The lead delegates with Orca's own agent launching; this plugin orchestrates nothing itself.
import { OrcaAdapter, isChatHandle, type OrcaWorker } from "./adapter";
import { chatNote, leadPrompt, roleOf } from "../shared/prompt";
import { findRolesFile } from "./roles-files";
import type { PanelState } from "../shared/views";
import { Store } from "./store";

interface StatusPayload {
  terminalId?: string | null;
  paneKey?: string | null;
  state?: string;
  workspaceId?: string | null;
  title?: string | null;
  sessionId?: string | null;
}

interface LaunchEvent {
  agent: string;
  workspaceId: string | null;
  terminalId?: string;
  command: string;
}

/** Splits a POSIX shell command into words (quotes and backslashes as a shell reads them). */
function shellWords(command: string): string[] {
  const words: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]!;
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === "\\" && index + 1 < command.length && '"\\$`\n'.includes(command[index + 1]!)) current += command[++index];
      else current += char;
    } else if (/\s/.test(char)) {
      if (current) words.push(current);
      current = "";
    } else if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "\\" && index + 1 < command.length) {
      current += command[++index];
    } else {
      current += char;
    }
  }
  if (current) words.push(current);
  return words;
}

/** The value of `--prompt` in a launch command. */
function promptOf(command: string): string {
  const words = shellWords(command);
  const at = words.indexOf("--prompt");
  return at >= 0 ? (words[at + 1] ?? "") : "";
}

/** Strips terminal control sequences from screen text. */
function plain(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "");
}

const finished = (state: string) => state === "done" || state === "idle";

export default async function activate(orca: OrcaWorker): Promise<void> {
  const adapter = new OrcaAdapter(orca);
  const store = new Store(orca);
  await store.load();
  /** Chats this worker tried to make leads, so one chat is not adopted twice per run. */
  const adopted = new Set<string>();
  /** Launches seen working: their output is read when the turn ends. */
  const worked = new Set<string>();

  /** Makes a chat the lead of its workspace; true when it is one. */
  const adoptChat = async (terminalId: string, workspaceId: string | null): Promise<boolean> => {
    try {
      if (store.lead(terminalId)) return true;
      if (!workspaceId) return false;
      const path = (await adapter.listWorkspaces()).find((entry) => entry.id === workspaceId)?.path ?? null;
      if (!path) return false;
      const entry = findRolesFile(path);
      if (!entry) return false;
      store.setLead({ terminalId, workspaceId, path, teamName: entry.roles.name || entry.file, rolesFile: entry.file, adoptedAt: new Date().toISOString(), state: "working" });
      await adapter.mail(terminalId, `Roles: ты главный агент («${entry.roles.name || "команда"}»)`, `${chatNote()}\n\n${leadPrompt(entry.roles, entry.file)}`);
      orca.log(`adopted chat as lead of "${entry.roles.name}" at ${path}`);
      return true;
    } catch (error) {
      orca.log(`adopt: ${String(error)}`);
      return false;
    }
  };

  /** Records a launch: its context, and whether a working lead of that workspace started it or a person did. */
  const recordLaunch = (event: LaunchEvent): void => {
    const id = event.terminalId;
    if (!id || store.launch(id)) return;
    const prompt = promptOf(event.command);
    const lead = store.leads().find((entry) => entry.workspaceId === event.workspaceId && entry.state === "working") ?? null;
    store.addLaunch({
      id,
      workspaceId: event.workspaceId,
      workspacePath: lead?.path ?? null,
      agent: event.agent,
      command: event.command,
      prompt,
      role: roleOf(prompt),
      by: lead ? "lead" : "user",
      leadId: lead?.terminalId ?? null,
      state: "starting",
      startedAt: new Date().toISOString(),
      endedAt: null,
      output: null,
    });
    if (!lead) {
      void adapter
        .listWorkspaces()
        .then((rows) => rows.find((row) => row.id === event.workspaceId)?.path ?? null)
        .then((path) => path && store.patchLaunch(id, { workspacePath: path }))
        .catch(() => undefined);
    }
  };

  orca.hooks.on("agent.launch.before", (event: LaunchEvent, next: (event: LaunchEvent) => unknown) => {
    try {
      recordLaunch(event);
    } catch (error) {
      orca.log(`launch record: ${String(error)}`);
    }
    return next(event);
  });

  orca.events.on("agent.status.changed", (payload: StatusPayload) => {
    const terminalId = OrcaAdapter.handleOf(payload);
    if (!terminalId) return;
    adapter.noteStatus({ ...payload, terminalId, state: String(payload.state ?? "") });
    const state = String(payload.state ?? "");
    const lead = store.lead(terminalId);
    if (lead) store.patchLeadState(terminalId, state);
    if (store.launch(terminalId)) {
      if (state === "working") worked.add(terminalId);
      store.patchLaunch(terminalId, { state });
      // A turn that ends after work: read the conclusion once the screen has settled.
      if (finished(state) && worked.delete(terminalId)) {
        setTimeout(() => {
          void adapter
            .readTerminal(terminalId, 120)
            .then((lines) => store.patchLaunch(terminalId, { output: plain(lines.join("\n")).trim().slice(-8000), endedAt: new Date().toISOString() }))
            .catch(() => undefined);
        }, 1500);
      }
    }
    if (isChatHandle(terminalId) && state === "working" && !adopted.has(terminalId) && !lead) {
      void adoptChat(terminalId, payload.workspaceId ?? adapter.agents.get(terminalId)?.workspaceId ?? null).then((ok) => {
        if (ok) adopted.add(terminalId);
      });
    }
  });

  // ----- Panel
  orca.panels.handle("api.state", async (): Promise<PanelState> => {
    const focused = await adapter.focusedWorkspace();
    const rows = await adapter.listWorkspaces();
    const workspaceId = focused?.workspaceId ?? null;
    const row = rows.find((entry) => entry.id === workspaceId) ?? null;
    const path = row?.path ?? null;
    const entry = path ? findRolesFile(path) : null;
    const here = <T extends { workspaceId: string | null; path?: string | null; workspacePath?: string | null }>(record: T): boolean =>
      (!!workspaceId && record.workspaceId === workspaceId) || (!!path && (("path" in record && record.path === path) || ("workspacePath" in record && record.workspacePath === path)));
    return {
      focused: workspaceId ? { workspaceId, path, displayName: focused?.displayName ?? row?.name ?? path ?? "" } : null,
      rolesFile: entry ? { file: entry.file, roles: entry.roles } : null,
      leads: store
        .leads()
        .filter(here)
        .map((record) => ({ ...record, state: adapter.agents.get(record.terminalId)?.state ?? record.state })),
      launches: store.launches().filter(here).reverse(),
    };
  });
  orca.panels.handle("api.forgetLead", async (input: { terminalId?: string }) => {
    if (typeof input?.terminalId === "string") store.removeLead(input.terminalId);
    return { ok: true };
  });
  orca.log("roles: ready");
}
