// The roles file's shape: the same as Ensemble's team file (`.agents/teams/*.team.json`), so files written for it
// keep working. Reading the file is the worker's job (./roles-files.ts); this module also loads in the panel.
import { z } from "zod";

const name = z.string().trim().min(1);
const optionalText = z.string().trim().optional().transform((value) => (value ? value : undefined));

/** How an agent runs: the CLI Orca starts, optionally its model and whether it opens as a chat or a terminal. */
export const RuntimeSchema = z.object({
  agent: name,
  model: optionalText,
  surface: z.enum(["chat", "terminal"]).optional(),
});

export const RoleSchema = RuntimeSchema.extend({
  name,
  folders: z.array(z.string().trim().min(1)).default([]),
  instructions: z.string().default(""),
});

/** A candidate: an agent and model the lead may give work to, guided by its notes. */
export const CandidateSchema = RuntimeSchema.extend({
  name,
  notes: z.string().default(""),
});

export const RolesFileSchema = z.object({
  version: z.literal(1),
  name: z.string().default(""),
  goal: z.string().default(""),
  lead: RuntimeSchema.optional(),
  roles: z.array(RoleSchema).default([]),
  candidates: z.array(CandidateSchema).default([]),
});

export type Runtime = z.infer<typeof RuntimeSchema>;
export type Role = z.infer<typeof RoleSchema>;
export type Candidate = z.infer<typeof CandidateSchema>;
export type RolesFile = z.infer<typeof RolesFileSchema>;

/** Where roles files live in a workspace. */
export const TEAMS_DIR = ".agents/teams";

/** The agent and model as one label, such as `codex` or `opencode/zai/glm-5.3`. */
export function runtimeLabel(runtime: Runtime): string {
  return runtime.model ? `${runtime.agent}/${runtime.model}` : runtime.agent;
}

/** The `orca agent launch` command for a runtime, without the prompt. */
export function launchPrefix(runtime: Runtime): string {
  return ["orca agent launch", "--agent", runtime.agent, runtime.model ? `--model ${runtime.model}` : "", "--surface", runtime.surface ?? "terminal"].filter(Boolean).join(" ");
}
