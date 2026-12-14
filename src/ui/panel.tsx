// The Roles panel: the focused workspace's roles, the chats that lead it, and every agent launch with the context
// that was passed and the output that came back.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AgentAvatar, Badge, Dot, Empty, stateTone, useNow } from "./kit";
import { fetchState, forgetLead } from "./orca";
import { runtimeLabel, type RolesFile } from "../shared/roles";
import type { LaunchRecord } from "../shared/views";

const REFRESH_MS = 3000;

const pre = { whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "11px", lineHeight: "1.5", margin: "6px 0 0", maxHeight: "260px", overflow: "auto" } as CSSProperties;
const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "11px" } as CSSProperties;

const clock = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "—" : at.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
};

/** How long a launch runs, or ran. */
function duration(launch: LaunchRecord, now: number): string {
  const from = Date.parse(launch.startedAt);
  const to = launch.endedAt ? Date.parse(launch.endedAt) : now;
  const seconds = Math.max(0, Math.round((to - from) / 1000));
  return seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} мин ${seconds % 60} с`;
}

const STATE_LABEL: Record<string, string> = { starting: "запускается", working: "работает", done: "завершил", idle: "ожидает", blocked: "заблокирован", waiting: "ждёт" };

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <div className="stack" style={{ "--gap": "8px" } as CSSProperties}>
      <div className="row small muted" style={{ "--gap": "6px" } as CSSProperties}>
        <span className="label">{title}</span>
        {count !== undefined ? <span>· {count}</span> : null}
      </div>
      {children}
    </div>
  );
}

function Roles({ roles, file }: { roles: RolesFile; file: string }) {
  return (
    <div className="stack" style={{ "--gap": "8px" } as CSSProperties}>
      <div className="card pad stack" style={{ "--gap": "4px" } as CSSProperties}>
        <div className="row" style={{ "--gap": "8px" } as CSSProperties}>
          <span className="strong">{roles.name || "Команда"}</span>
          <span className="grow" />
          <span className="tiny muted ellipsis" style={{ maxWidth: "60%" }}>{file}</span>
        </div>
        {roles.goal ? <div className="small">{roles.goal}</div> : null}
      </div>
      {roles.roles.map((role) => (
        <div key={role.name} className="card pad stack" style={{ "--gap": "4px" } as CSSProperties}>
          <div className="row" style={{ "--gap": "8px" } as CSSProperties}>
            <AgentAvatar agent={role.agent} model={role.model} />
            <div className="stack" style={{ "--gap": "0" } as CSSProperties}>
              <div className="strong">{role.name}</div>
              <div className="tiny muted">{runtimeLabel(role)}{role.folders.length ? ` · ${role.folders.join(", ")}` : ""}</div>
            </div>
          </div>
          {role.instructions ? <div className="small muted">{role.instructions}</div> : null}
        </div>
      ))}
      {roles.candidates.map((candidate) => (
        <div key={candidate.name} className="card pad stack" style={{ "--gap": "4px" } as CSSProperties}>
          <div className="row" style={{ "--gap": "8px" } as CSSProperties}>
            <AgentAvatar agent={candidate.agent} model={candidate.model} />
            <div className="stack" style={{ "--gap": "0" } as CSSProperties}>
              <div className="row" style={{ "--gap": "6px" } as CSSProperties}>
                <span className="strong">{candidate.name}</span>
                <Badge>кандидат</Badge>
              </div>
              <div className="tiny muted">{runtimeLabel(candidate)}</div>
            </div>
          </div>
          {candidate.notes ? <div className="small muted">{candidate.notes}</div> : null}
        </div>
      ))}
    </div>
  );
}

function Launch({ launch, now }: { launch: LaunchRecord; now: number }) {
  const [open, setOpen] = useState(false);
  const running = launch.state === "working";
  return (
    <div className="card pad stack" style={{ "--gap": "6px" } as CSSProperties}>
      <div className="row" style={{ "--gap": "8px", cursor: "pointer" } as CSSProperties} onClick={() => setOpen(!open)} title={open ? "Свернуть" : "Контекст и вывод"}>
        <AgentAvatar agent={launch.agent} size={22} />
        <div className="stack grow" style={{ "--gap": "0" } as CSSProperties}>
          <div className="row" style={{ "--gap": "6px" } as CSSProperties}>
            <span className="strong">{launch.role ?? launch.agent}</span>
            <Badge>{launch.by === "lead" ? "лид" : "вручную"}</Badge>
            <Badge>{launch.kind === "chat" ? "чат" : "терминал"}</Badge>
          </div>
          <div className="row tiny muted" style={{ "--gap": "6px" } as CSSProperties}>
            <Dot tone={stateTone(launch.state)} live={running} />
            <span>{STATE_LABEL[launch.state] ?? launch.state}</span>
            <span>· {clock(launch.startedAt)}</span>
            <span>· {duration(launch, now)}</span>
            {launch.model || launch.agent !== launch.role ? <span>· {launch.model ?? launch.agent}</span> : null}
          </div>
        </div>
        <span className="muted">{open ? "▴" : "▾"}</span>
      </div>
      {open ? (
        <div className="stack" style={{ "--gap": "8px" } as CSSProperties}>
          <div>
            <div className="label">Контекст, который передал лид</div>
            <pre style={pre}>{launch.prompt || "—"}</pre>
          </div>
          <div>
            <div className="label">Вывод агента</div>
            {launch.output ? <pre style={{ ...pre, ...mono }}>{launch.output}</pre> : <div className="small muted">{running ? " ещё работает" : "—"}</div>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Panel() {
  const [data, setData] = useState<Awaited<ReturnType<typeof fetchState>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useNow(REFRESH_MS);

  useEffect(() => {
    let alive = true;
    const load = () => fetchState().then((value) => alive && (setData(value), setError(null))).catch((cause) => alive && setError(String(cause)));
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const now = Date.now();
  const launches = useMemo(() => data?.launches ?? [], [data]);
  return (
    <div className="stack" style={{ "--gap": "12px" } as CSSProperties}>
      <div className="stack" style={{ "--gap": "2px" } as CSSProperties}>
        <div className="strong ellipsis">{data?.focused?.displayName ?? "Роли"}</div>
        <div className="tiny muted ellipsis" title={data?.focused?.path ?? ""}>{data?.focused?.path ?? (error ? "" : "Загрузка…")}</div>
      </div>
      {error ? <div className="callout small" style={{ "--tone": "var(--bad)" } as CSSProperties}>{error}</div> : null}
      {data && !data.rolesFile ? (
        <Empty icon="users">В этой папке нет файла ролей. Положи один файл `.agents/teams/*.team.json` — и новые чаты здесь станут главными агентами.</Empty>
      ) : null}
      {data?.rolesFile ? <Section title="Роли"><Roles roles={data.rolesFile.roles} file={data.rolesFile.file} /></Section> : null}
      {data?.rolesFile ? (
        <Section title="Главные агенты" count={data.leads.length}>
          {data.leads.length ? (
            data.leads.map((lead) => (
              <div key={lead.terminalId} className="card pad row" style={{ "--gap": "8px" } as CSSProperties}>
                <Dot tone={stateTone(lead.state)} live={lead.state === "working"} />
                <div className="stack grow" style={{ "--gap": "0" } as CSSProperties}>
                  <div className="small">«{lead.teamName}» · с {clock(lead.adoptedAt)}</div>
                  <div className="tiny muted">{STATE_LABEL[lead.state] ?? lead.state}</div>
                </div>
                <button className="btn" style={{ ...mono, padding: "2px 8px" } as CSSProperties} onClick={() => void forgetLead(lead.terminalId).then(() => setData({ ...data, leads: data.leads.filter((entry) => entry.terminalId !== lead.terminalId) }))} title="Забыть: чат остаётся, но перестаёт считаться главным">забыть</button>
              </div>
            ))
          ) : (
            <div className="small muted">Пока нет: чат становится главным, когда ты пишешь в него первое сообщение.</div>
          )}
        </Section>
      ) : null}
      {data?.rolesFile ? (
        <Section title="Запуски агентов" count={launches.length}>
          {launches.length ? launches.map((launch) => <Launch key={launch.id} launch={launch} now={now} />) : (
            <div className="small muted">Главный ещё никого не запускал. Каждый запуск появится здесь с контекстом и выводом.</div>
          )}
        </Section>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Panel />);
