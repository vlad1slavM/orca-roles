// The plugin's worker: every chat of a roles workspace becomes its lead (it gets the roles and the rules by mail),
// and every agent the lead launches is recorded with its context, so the panel can show who worked on what and what
// came back. The lead delegates with Orca's own agent launching; this plugin orchestrates nothing itself.
import { OrcaAdapter, isChatHandle, type OrcaWorker } from "./adapter";
import { firstUserText, lastAssistantText, recentSession } from "./opencode-db";
import { MESSAGE_PREFIX, PROMPT_VERSION, chatNote, leadPrompt, roleOf } from "../shared/prompt";
import type { LeadRecord, PanelState } from "../shared/views";
import { findRolesFile, rolesFingerprint, type RolesFileEntry } from "./roles-files";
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

/** A line that is only an agent's interface (box frames, the input box) and says nothing. */
const CHROME = /^[\s│┃┆┇┊┋╭╮╰╯┌┐└┘├┤┬┴┼─━═\-_=·•*>\]\[(){}|+`~]*$/;

/** What an agent said on its screen: control sequences, frames and blank runs removed, the newest lines kept. */
function screenText(text: string): string {
  const lines = plain(text)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() && !CHROME.test(line));
  const kept: string[] = [];
  for (const line of lines) {
    if (kept.length && kept[kept.length - 1] === line) continue;
    kept.push(line);
  }
  return kept.slice(-40).join("\n").slice(-8000);
}

const finished = (state: string) => state === "done" || state === "idle";
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export default async function activate(orca: OrcaWorker): Promise<void> {
  const adapter = new OrcaAdapter(orca);
  const store = new Store(orca);
  await store.load();
  /** Launches seen working: their output is read when the turn ends. */
  const worked = new Set<string>();
  /** Chats being classified right now: a member the lead launched, or the person's chat that becomes the lead. */
  const classifying = new Set<string>();

  /** OpenCode sessions already linked to a launch or a lead. */
  const linkedSessions = (): string[] => [...store.launches().map((launch) => launch.sessionId), ...store.leads().map((lead) => lead.sessionId)].filter((id): id is string => !!id);

  /** The lead of a workspace that launched something: its newest lead record. */
  const leadOf = (workspaceId: string | null) => store.leads().find((record) => record.workspaceId === workspaceId) ?? null;

  /** Makes a chat the lead of its workspace; true when it is one. */
  const adoptChat = async (terminalId: string, workspaceId: string, path: string, entry: RolesFileEntry, session: { id: string; title: string } | null): Promise<boolean> => {
    const name = entry.roles.name || entry.file;
    store.setLead({ terminalId, workspaceId, path, teamName: name, rolesFile: entry.file, adoptedAt: new Date().toISOString(), state: "working", sessionId: session?.id ?? null, title: session?.title ?? null, rolesFingerprint: told(entry.file) });
    await adapter.mail(terminalId, `Roles: ты главный агент («${entry.roles.name || "команда"}»)`, `${chatNote()}\n\n${leadPrompt(entry.roles, entry.file)}`);
    orca.log(`adopted chat as lead of "${entry.roles.name}" at ${path}`);
    return true;
  };

  /**
   * A chat of a roles workspace that just started working: its own first message says what it is. A context packet
   * with a role tag is a member the lead launched; anything else is the person's chat, which becomes the lead.
   */
  const classifyChat = async (terminalId: string, workspaceId: string | null): Promise<void> => {
    try {
      if (!workspaceId || store.lead(terminalId) || store.launch(terminalId)) return;
      const path = (await adapter.listWorkspaces()).find((row) => row.id === workspaceId)?.path ?? null;
      if (!path) return;
      const entry = findRolesFile(path);
      if (!entry) return;
      const at = Date.now();
      let session = await recentSession(path, at, linkedSessions());
      if (!session) {
        // OpenCode may still be writing the session the status event is about.
        await sleep(1500);
        session = await recentSession(path, at, linkedSessions());
      }
      if (!session) return;
      const prompt = await firstUserText(session.id);
      const role = prompt ? roleOf(prompt) : null;
      if (prompt && role) {
        const lead = leadOf(workspaceId);
        store.addLaunch({
          id: terminalId,
          kind: "chat",
          workspaceId,
          workspacePath: path,
          agent: "opencode",
          model: session.model,
          title: session.title,
          sessionId: session.id,
          command: "",
          prompt,
          role,
          by: lead ? "lead" : "user",
          leadId: lead?.terminalId ?? null,
          state: "working",
          startedAt: new Date(session.timeCreated || at).toISOString(),
          endedAt: null,
          output: null,
        });
        return;
      }
      await adoptChat(terminalId, workspaceId, path, entry, session);
    } catch (error) {
      orca.log(`classify chat: ${String(error)}`);
    }
  };

  /** Leads being brought up to date right now. */
  const syncing = new Set<string>();
  /** What a lead is told: the roles file's text and the version of these instructions. */
  const told = (file: string): string | null => {
    const fingerprint = rolesFingerprint(file);
    return fingerprint ? `${fingerprint}:${PROMPT_VERSION}` : null;
  };

  /** Sends a lead the roles again when their file changed since it last received them (it reads mail between turns). */
  const syncLead = async (lead: LeadRecord): Promise<void> => {
    try {
      const entry = findRolesFile(lead.path);
      if (!entry) return;
      const fingerprint = told(entry.file);
      if (!fingerprint || fingerprint === lead.rolesFingerprint) return;
      await adapter.mail(lead.terminalId, "Roles: роли изменились", `${MESSAGE_PREFIX} Файл ролей изменился. Вот актуальные роли и правила — дальше работай по ним.\n\n${leadPrompt(entry.roles, entry.file)}`);
      store.setLead({ ...lead, rolesFingerprint: fingerprint });
      orca.log(`sent the changed roles to a lead at ${lead.path}`);
    } catch (error) {
      orca.log(`sync lead: ${String(error)}`);
    }
  };

  /** Reads a finished launch's output: an OpenCode chat's last answer, or a terminal's last lines. */
  const captureOutput = async (id: string): Promise<void> => {
    const launch = store.launch(id);
    if (!launch) return;
    try {
      if (launch.kind === "chat" && launch.sessionId) {
        const text = await lastAssistantText(launch.sessionId);
        store.patchLaunch(id, { output: text ?? launch.output, endedAt: new Date().toISOString() });
        return;
      }
      const lines = await adapter.readTerminal(id, 200);
      store.patchLaunch(id, { output: screenText(lines.join("\n")), endedAt: new Date().toISOString() });
    } catch {
      // The terminal may be gone already; the launch keeps what it had.
    }
  };

  /** Records a terminal launch: its context, and whether a working lead of that workspace started it or a person did. */
  const recordTerminalLaunch = (event: LaunchEvent): void => {
    const id = event.terminalId;
    if (!id || store.launch(id)) return;
    const prompt = promptOf(event.command);
    const lead = store.leads().find((entry) => entry.workspaceId === event.workspaceId && entry.state === "working") ?? null;
    store.addLaunch({
      id,
      kind: "terminal",
      workspaceId: event.workspaceId,
      workspacePath: lead?.path ?? null,
      agent: event.agent,
      model: null,
      title: null,
      sessionId: null,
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
      recordTerminalLaunch(event);
    } catch (error) {
      orca.log(`launch record: ${String(error)}`);
    }
    return next(event);
  });

  orca.events.on("agent.status.changed", (payload: StatusPayload) => {
    const terminalId = OrcaAdapter.handleOf(payload);
    if (!terminalId) return;
    const state = String(payload.state ?? "");
    adapter.noteStatus({ ...payload, terminalId, state });
    const asLead = store.lead(terminalId);
    if (asLead) {
      store.patchLeadState(terminalId, state);
      if (state === "working" && !syncing.has(terminalId)) {
        syncing.add(terminalId);
        void syncLead(asLead).finally(() => syncing.delete(terminalId));
      }
    }
    if (store.launch(terminalId)) {
      if (state === "working") worked.add(terminalId);
      store.patchLaunch(terminalId, { state });
      // A turn that ends after work: read the conclusion once the screen, or the chat's store, has settled.
      if (finished(state) && worked.delete(terminalId)) setTimeout(() => void captureOutput(terminalId), 1500);
      return;
    }
    if (isChatHandle(terminalId) && state === "working" && !classifying.has(terminalId)) {
      classifying.add(terminalId);
      void classifyChat(terminalId, payload.workspaceId ?? adapter.agents.get(terminalId)?.workspaceId ?? null).finally(() => classifying.delete(terminalId));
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
