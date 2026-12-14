import type { RolesFile } from "./roles";

/** One agent launch in a workspace: who started it, with which context, and what came back. */
export interface LaunchRecord {
  /** The terminal Orca started the agent in. */
  id: string;
  workspaceId: string | null;
  workspacePath: string | null;
  agent: string;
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
}

export interface PanelState {
  focused: { workspaceId: string | null; path: string | null; displayName: string } | null;
  rolesFile: { file: string; roles: RolesFile } | null;
  leads: LeadRecord[];
  launches: LaunchRecord[];
}
