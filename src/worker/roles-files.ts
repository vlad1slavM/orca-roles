// Reading the roles file of a workspace: the same place as Ensemble's team file, `.agents/teams/*.team.json`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RolesFileSchema, TEAMS_DIR, type RolesFile } from "../shared/roles";

export interface RolesFileEntry {
  file: string;
  roles: RolesFile;
}

/** Reads one roles file; null when it is missing or invalid. */
export function readRolesFile(path: string): RolesFileEntry | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = RolesFileSchema.safeParse(JSON.parse(text));
    return parsed.success ? { file: path, roles: parsed.data } : null;
  } catch {
    return null;
  }
}

/** The workspace's roles file: the only `*.team.json` under `.agents/teams`; null when there is none or several. */
export function findRolesFile(root: string): RolesFileEntry | null {
  const dir = join(root, TEAMS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir).filter((entry) => entry.endsWith(".team.json"));
  } catch {
    return null;
  }
  if (names.length !== 1) return null;
  return readRolesFile(join(dir, names[0]!));
}
