// Reads OpenCode's own session store (read-only, with the sqlite3 command): the full first message and the last
// answer of a chat. Orca's host API tells that a chat exists and how it is doing, but never what was said in it.
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const DATABASE = join(homedir(), ".local", "share", "opencode", "opencode.db");
const SQLITE = "/usr/bin/sqlite3";

/** A row of OpenCode's `session_v2`. */
export interface ChatSession {
  id: string;
  directory: string;
  title: string;
  /** The model id with its provider, such as `zai/glm-5.3`; null when the session does not say. */
  model: string | null;
  timeCreated: number;
  timeBusy: number | null;
  timeIdle: number | null;
  idleOutcome: string | null;
}

const literal = (value: string | number): string => (typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`);

/** Runs one read-only query; `-json` gives one object per row. */
function rows<T>(sql: string): Promise<T[]> {
  return new Promise<T[]>((resolve, reject) => {
    execFile(SQLITE, ["-json", `file:${DATABASE}?mode=ro`, sql], { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(String(stderr || error.message).slice(0, 300)));
      const text = stdout.trim();
      if (!text) return resolve([]);
      try {
        const parsed = JSON.parse(text) as unknown;
        resolve(Array.isArray(parsed) ? (parsed as T[]) : []);
      } catch {
        resolve([]);
      }
    });
  });
}

function toSession(row: Record<string, unknown>): ChatSession {
  let model: string | null = null;
  try {
    const parsed = JSON.parse(String(row.model ?? "null")) as { id?: string; providerID?: string } | null;
    model = parsed?.id ? `${parsed.providerID ?? ""}/${parsed.id}`.replace(/^\//, "") : null;
  } catch {
    model = null;
  }
  const number = (value: unknown): number | null => (typeof value === "number" ? value : typeof value === "string" && value ? Number(value) : null);
  return {
    id: String(row.id ?? ""),
    directory: String(row.directory ?? ""),
    title: String(row.title ?? ""),
    model,
    timeCreated: number(row.time_created) ?? 0,
    timeBusy: number(row.time_busy),
    timeIdle: number(row.time_idle),
    idleOutcome: typeof row.idle_outcome === "string" ? row.idle_outcome : null,
  };
}

/**
 * The chat session OpenCode created in a folder shortly before `at`: the newest one created in the window, skipping
 * the sessions already linked to something. Null when OpenCode has none there.
 */
export async function recentSession(directory: string, at: number, skip: readonly string[] = [], windowMs = 10 * 60_000): Promise<ChatSession | null> {
  const found = await rows<Record<string, unknown>>(
    `SELECT id, directory, title, model, time_created, time_busy, time_idle, idle_outcome FROM session_v2
     WHERE directory = ${literal(directory)} AND time_created <= ${at + 5000} AND time_created >= ${Math.max(0, at - windowMs)}
     ORDER BY time_created DESC LIMIT 12;`,
  );
  return found.map(toSession).find((session) => !skip.includes(session.id)) ?? null;
}

/** The chat's first message: what the person, or the lead that launched the chat, asked for. */
export async function firstUserText(sessionId: string): Promise<string | null> {
  const found = await rows<{ data: string }>(`SELECT data FROM session_message WHERE session_id = ${literal(sessionId)} AND type = 'user' ORDER BY seq LIMIT 1;`);
  if (!found[0]) return null;
  try {
    const text = (JSON.parse(found[0].data) as { text?: unknown }).text;
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}

/** The chat's last answer: the text parts of its newest assistant messages that have any, in order. */
export async function lastAssistantText(sessionId: string): Promise<string | null> {
  const found = await rows<{ seq: number; ordinal: number; data: string }>(
    `SELECT m.seq AS seq, p.ordinal AS ordinal, p.data AS data FROM session_message m JOIN session_part p ON p.message_id = m.id
     WHERE m.session_id = ${literal(sessionId)} AND m.type = 'assistant' AND p.type = 'text' ORDER BY m.seq DESC, p.ordinal DESC LIMIT 12;`,
  );
  const texts: string[] = [];
  let lastSeq: number | null = null;
  for (const row of found) {
    // Only the newest assistant message that carries text: earlier ones belong to earlier steps of the turn.
    if (lastSeq !== null && row.seq !== lastSeq) break;
    lastSeq = row.seq;
    try {
      const text = (JSON.parse(row.data) as { text?: unknown }).text;
      if (typeof text === "string" && text.trim()) texts.unshift(text);
    } catch {
      // A part that is not JSON text: skip it.
    }
  }
  return texts.length ? texts.join("\n\n") : null;
}
