// The frame's link to Orca and to the plugin's worker. Orca defines a frozen `window.orca` before any plugin code runs.
import { toJson } from "../shared/json";
import type { PanelState } from "../shared/views";

interface OrcaFrame {
  api: { major: number; minor: number };
  locale: string;
  plugin: { request<T = unknown>(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<T> };
}

declare global {
  interface Window {
    orca: OrcaFrame;
  }
}

/** Calls the plugin's worker; starts it if needed. */
function call<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
  // Orca accepts only plain JSON here: an `undefined` field would fail the request with "Invalid input".
  return window.orca.plugin.request<T>(`api.${name}`, toJson({ ...input, locale: window.orca.locale }), { timeoutMs: 60_000 });
}

/** The focused workspace's roles, leads and launches. */
export const fetchState = (): Promise<PanelState> => call<PanelState>("state");

/** Ends a chat's lead record; the chat itself stays as it is. */
export const forgetLead = (terminalId: string): Promise<{ ok: boolean }> => call<{ ok: boolean }>("forgetLead", { terminalId });
