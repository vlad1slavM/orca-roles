import type { RolesFile } from "./roles";

/** One agent launch in a workspace: who started it, with which context, and what came back. */
export interface LaunchRecord {
  /** The terminal Orca started the agent in; for a chat, its handle. */
  id: string;
  /** "chat": an OpenCode chat the lead launched; "terminal": an agent CLI in a terminal. */
  kind: "terminal" | "chat";
  workspaceId: string | null;
  workspacePath: string | null;
  agent: string;
  /** The model a chat runs on, such as `zai/glm-5.3`; null for a terminal agent. */
  model: string | null;
  title: string | null;
  /** The OpenCode session of a chat; null for a terminal agent. */
  sessionId: string | null;
  command: string;
  /** The context packet: the launch command's prompt. */
  prompt: string;
  /** The role the prompt names with `[role: name]`, when it does. */
  role: string | null;
  by: "lead" | "user";
  leadId: string | null;
  state: string;
  startedAt: string;
  endedAt: string | null;
  /** The last lines of the agent's terminal, read when its turn first ended. */
  output: string | null;
}

/** A chat that became a workspace's lead. */
export interface LeadRecord {
  terminalId: string;
  workspaceId: string | null;
  path: string;
  teamName: string;
  rolesFile: string;
  adoptedAt: string;
  state: string;
  /** The chat's OpenCode session, when it was found. */
  sessionId: string | null;
  title: string | null;
  /** The roles file as the lead last received it; a change makes the lead get the roles again. */
  rolesFingerprint: string | null;
}

export interface PanelState {
  focused: { workspaceId: string | null; path: string | null; displayName: string } | null;
  rolesFile: { file: string; roles: RolesFile } | null;
  leads: LeadRecord[];
  launches: LaunchRecord[];
}
