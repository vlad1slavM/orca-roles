// The Roles panel. Two tabs: "Запуски" is the story of the focused workspace — the lead, the agents it launched,
// what it passed to each and what came back — and "Роли" is the reference: the roles and their rules.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { AgentAvatar, Badge, Dot, Empty, Segmented, stateTone, useNow } from "./kit";
import { fetchState, forgetLead } from "./orca";
import { runtimeLabel, type RolesFile } from "../shared/roles";
import type { LaunchRecord, LeadRecord, PanelState } from "../shared/views";

const REFRESH_MS = 3000;

const pre = { whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: "11px", lineHeight: "1.5", margin: "6px 0 0", maxHeight: "240px", overflow: "auto" } as CSSProperties;
const mono = { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "11px" } as CSSProperties;
const gap = (value: string): CSSProperties => ({ "--gap": value } as CSSProperties);

const STATE_LABEL: Record<string, string> = { starting: "запускается", working: "работает", done: "завершил", idle: "ожидает", blocked: "заблокирован", waiting: "ждёт" };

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

const stateText = (state: string) => STATE_LABEL[state] ?? state;

/** The same states as they fit in a diagram node. */
const NODE_STATE: Record<string, string> = { starting: "запуск", working: "работает", done: "готово", idle: "ожидает", blocked: "нужен ты", waiting: "ждёт" };
const nodeState = (state: string) => NODE_STATE[state] ?? state;

// ----- Запуски: the lead, its launches, and what went each way

interface Group {
  key: string;
  lead: LeadRecord | null;
  launches: LaunchRecord[];
}

/** The launches of a workspace, by the lead that made them; the group that was active last comes first. */
function groupLaunches(data: PanelState): Group[] {
  const byTime = (a: LaunchRecord, b: LaunchRecord) => a.startedAt.localeCompare(b.startedAt);
  const groups: Group[] = data.leads.map((lead) => ({ key: lead.terminalId, lead, launches: data.launches.filter((launch) => launch.leadId === lead.terminalId).sort(byTime) }));
  const orphans = data.launches.filter((launch) => !data.leads.some((lead) => lead.terminalId === launch.leadId)).sort(byTime);
  if (orphans.length) groups.push({ key: "manual", lead: null, launches: orphans });
  const lastActive = (group: Group) => group.launches.at(-1)?.startedAt ?? group.lead?.adoptedAt ?? "";
  return groups.sort((a, b) => lastActive(b).localeCompare(lastActive(a)));
}

const DIAGRAM_WIDTH = 440;
const LEAD = { x: DIAGRAM_WIDTH / 2 - 92, y: 4, w: 184, h: 56 };
/** The agents sit in one line under the lead; a line holds four. */
const NODE = { w: 96, h: 92, gapX: 12, top: 128 };
const SHOWN_IN_DIAGRAM = 4;

/** The lead above, the agents it launched below, and what went each way between them. */
function FlowDiagram({ lead, launches, selected, onSelect }: { lead: LeadRecord | null; launches: LaunchRecord[]; selected: string | null; onSelect(id: string | null): void }) {
  // The newest launches are the ones in the diagram; the list below has all of them.
  const shown = launches.slice(-SHOWN_IN_DIAGRAM);
  const height = NODE.top + NODE.h + 4;
  const left = (DIAGRAM_WIDTH - (shown.length * NODE.w + (shown.length - 1) * NODE.gapX)) / 2;
  const position = (index: number) => ({ x: left + index * (NODE.w + NODE.gapX), y: NODE.top });
  const leadOut = { x: DIAGRAM_WIDTH / 2, y: LEAD.y + LEAD.h };
  return (
    <div className="stack" style={gap("4px")}>
      <svg viewBox={`0 0 ${DIAGRAM_WIDTH} ${height}`} width="100%" style={{ display: "block", overflow: "hidden" }} role="img" aria-label="Схема запусков агентов">
        <defs>
          <marker id="roles-arrow-context" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--primary)" />
          </marker>
          <marker id="roles-arrow-result" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--ok)" />
          </marker>
        </defs>
        {shown.map((launch, index) => {
          const at = position(index);
          const mid = { x: at.x + NODE.w / 2, y: at.y };
          const bend = Math.min(44, (mid.y - leadOut.y) / 2);
          return (
            <g key={launch.id}>
              <path d={`M ${leadOut.x - 6} ${leadOut.y} C ${leadOut.x - 6} ${leadOut.y + bend}, ${mid.x} ${mid.y - bend}, ${mid.x} ${mid.y - 3}`} fill="none" stroke="var(--primary)" strokeWidth="1.4" opacity="0.85" markerEnd="url(#roles-arrow-context)" />
              <path d={`M ${mid.x + 16} ${mid.y - 3} C ${mid.x + 16} ${mid.y - bend}, ${leadOut.x + 22} ${leadOut.y + bend}, ${leadOut.x + 22} ${leadOut.y + 2}`} fill="none" stroke="var(--ok)" strokeWidth="1.2" strokeDasharray="4 3" opacity="0.8" markerEnd="url(#roles-arrow-result)" />
            </g>
          );
        })}
        <foreignObject x={LEAD.x} y={LEAD.y} width={LEAD.w} height={LEAD.h} style={{ overflow: "hidden" }}>
          <div className="flow-node flow-lead">
            <AgentAvatar agent="opencode" size={22} />
            <div className="stack grow" style={gap("0")}>
              <div className="row" style={gap("6px")}>
                <span className="strong small">Главный агент</span>
                {lead ? <Dot tone={stateTone(lead.state)} live={lead.state === "working"} /> : null}
              </div>
              <div className="tiny muted ellipsis">{lead ? lead.title || `«${lead.teamName}» · с ${clock(lead.adoptedAt)}` : "запуски вручную, без главного"}</div>
            </div>
          </div>
        </foreignObject>
        {shown.map((launch, index) => {
          const at = position(index);
          const running = launch.state === "working" || launch.state === "starting";
          return (
            <foreignObject key={launch.id} x={at.x} y={at.y} width={NODE.w} height={NODE.h} style={{ overflow: "hidden" }}>
              <div className={`flow-node${selected === launch.id ? " flow-node-on" : ""}`} style={{ cursor: "pointer" }} onClick={() => onSelect(selected === launch.id ? null : launch.id)} title="Контекст и вывод">
                <div className="row" style={gap("6px")}>
                  <AgentAvatar agent={launch.agent} size={18} />
                  <span className="strong small ellipsis" style={{ minWidth: 0 }}>{launch.role ?? launch.agent}</span>
                </div>
                <div className="tiny muted ellipsis" style={{ minWidth: 0 }}>{launch.model ?? launch.agent}</div>
                <div className="row tiny" style={gap("5px")}>
                  <Dot tone={stateTone(launch.state)} live={running} />
                  <span className="ellipsis">{nodeState(launch.state)}</span>
                </div>
                <div className="tiny muted ellipsis">{duration(launch, Date.now())}</div>
              </div>
            </foreignObject>
          );
        })}
      </svg>
      <div className="row tiny muted" style={{ ...gap("12px"), justifyContent: "center" }}>
        <span><span style={{ color: "var(--primary)" }}>━</span> контекст: главный → агент</span>
        <span><span style={{ color: "var(--ok)" }}>╌</span> вывод: агент → главный</span>
      </div>
      {launches.length > SHOWN_IN_DIAGRAM ? <div className="tiny muted" style={{ textAlign: "center" }}>в схеме последние {SHOWN_IN_DIAGRAM} из {launches.length}; остальные — в списке ниже</div> : null}
    </div>
  );
}

/** One launch as a timeline row; opened, it shows what went each way. */
function Handoff({ launch, open, onToggle, now }: { launch: LaunchRecord; open: boolean; onToggle(): void; now: number }) {
  const running = launch.state === "working" || launch.state === "starting";
  return (
    <div className="handoff">
      <div className="handoff-rail" aria-hidden="true" />
      <div className="handoff-body">
        <div className="row" style={{ ...gap("8px"), cursor: "pointer" }} onClick={onToggle} title={open ? "Свернуть" : "Что передал и что получил"}>
          <Dot tone={stateTone(launch.state)} live={running} />
          <span className="tiny muted" style={{ fontVariantNumeric: "tabular-nums" }}>{clock(launch.startedAt)}</span>
          <AgentAvatar agent={launch.agent} size={18} />
          <span className="strong small ellipsis" style={{ minWidth: 0, flex: "0 1 auto" }}>{launch.role ?? launch.agent}</span>
          <span className="tiny muted ellipsis grow" style={{ minWidth: 0, flex: "1 1 auto" }}>{launch.model ?? launch.agent}</span>
          {launch.kind === "chat" ? <Badge>чат</Badge> : null}
          <span className="tiny muted" style={{ fontVariantNumeric: "tabular-nums", flex: "none" }}>{duration(launch, now)}</span>
          <span className="muted" style={{ flex: "none" }}>{open ? "▴" : "▾"}</span>
        </div>
        {open ? (
          <div className="handoff-detail">
            <div>
              <div className="label"><span style={{ color: "var(--primary)" }}>→</span> передал главный</div>
              <pre style={pre}>{launch.prompt || "—"}</pre>
            </div>
            <div>
              <div className="label" style={{ marginTop: "4px" }}><span style={{ color: "var(--ok)" }}>←</span> вернул агент</div>
              {launch.output ? <pre style={{ ...pre, ...mono }}>{launch.output}</pre> : <div className="small muted">{running ? "ещё работает" : launch.by === "lead" ? "ответ придёт в чат главного агента" : "—"}</div>}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function RunsTab({ data, now }: { data: PanelState; now: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => groupLaunches(data), [data]);
  if (!data.rolesFile) {
    return (
      <Empty icon="users">
        В этой папке нет файла ролей. Положи один файл <span className="kbd">.agents/teams/*.team.json</span> — и чаты здесь получат главного агента.
      </Empty>
    );
  }
  if (!groups.length) return <Empty icon="bot">Пока пусто. Напиши задачу в чат этого воркспейса: он станет главным агентом, и здесь появится схема его запусков.</Empty>;
  return (
    <div className="stack" style={gap("12px")}>
      {groups.map((group) =>
        !group.launches.length && group.lead ? (
          <div key={group.key} className="card pad row" style={gap("8px")}>
            <AgentAvatar agent="opencode" size={20} />
            <div className="stack grow" style={gap("0")}>
              <div className="small">Главный агент «{group.lead.teamName}»</div>
              <div className="tiny muted">{stateText(group.lead.state)} · с {clock(group.lead.adoptedAt)} · запусков пока нет</div>
            </div>
            <Dot tone={stateTone(group.lead.state)} live={group.lead.state === "working"} />
          </div>
        ) : (
          <div key={group.key} className="stack" style={gap("8px")}>
            <FlowDiagram lead={group.lead} launches={group.launches} selected={open} onSelect={setOpen} />
            <div className="stack" style={gap("2px")}>
              {group.launches.map((launch) => (
                <Handoff key={launch.id} launch={launch} open={open === launch.id} onToggle={() => setOpen(open === launch.id ? null : launch.id)} now={now} />
              ))}
            </div>
          </div>
        ),
      )}
    </div>
  );
}

// ----- Роли: the reference

function RoleCard({ name, agent, model, folders, text, candidate }: { name: string; agent: string; model?: string; folders?: string[]; text?: string; candidate?: boolean }) {
  return (
    <div className="card pad stack" style={gap("4px")}>
      <div className="row" style={gap("8px")}>
        <AgentAvatar agent={agent} model={model} />
        <div className="stack grow" style={gap("0")}>
          <div className="row" style={gap("6px")}>
            <span className="strong">{name}</span>
            {candidate ? <Badge>кандидат</Badge> : null}
          </div>
          <div className="tiny muted">{runtimeLabel({ agent, model })}{folders?.length ? ` · ${folders.join(", ")}` : ""}</div>
        </div>
      </div>
      {text ? <div className="small muted">{text}</div> : null}
    </div>
  );
}

function RolesTab({ data }: { data: PanelState }) {
  const roles = data.rolesFile?.roles;
  if (!roles || !data.rolesFile) return <Empty icon="users">В этой папке нет файла ролей.</Empty>;
  return (
    <div className="stack" style={gap("8px")}>
      <div className="card pad stack" style={gap("4px")}>
        <div className="row" style={gap("8px")}>
          <span className="strong">{roles.name || "Команда"}</span>
          <span className="grow" />
          <span className="tiny muted ellipsis" style={{ maxWidth: "60%" }} title={data.rolesFile.file}>{data.rolesFile.file.split("/").slice(-1)[0]}</span>
        </div>
        {roles.goal ? <div className="small">{roles.goal}</div> : null}
      </div>
      <div className="label">Роли</div>
      {roles.roles.map((role) => <RoleCard key={role.name} name={role.name} agent={role.agent} model={role.model} folders={role.folders} text={role.instructions} />)}
      {roles.candidates.length ? <div className="label">Кандидаты</div> : null}
      {roles.candidates.map((candidate) => <RoleCard key={candidate.name} name={candidate.name} agent={candidate.agent} model={candidate.model} text={candidate.notes} candidate />)}
      <div className="label">Главные агенты здесь</div>
      {data.leads.length ? (
        data.leads.map((lead) => (
          <div key={lead.terminalId} className="card pad row" style={gap("8px")}>
            <Dot tone={stateTone(lead.state)} live={lead.state === "working"} />
            <div className="stack grow" style={gap("0")}>
              <div className="small ellipsis">{lead.title || `«${lead.teamName}»`}</div>
              <div className="tiny muted">{stateText(lead.state)} · с {clock(lead.adoptedAt)}</div>
            </div>
            <button className="btn" style={{ ...mono, padding: "2px 8px" }} onClick={() => void forgetLead(lead.terminalId).catch(() => undefined)} title="Забыть: чат останется, но перестанет считаться главным">забыть</button>
          </div>
        ))
      ) : (
        <div className="small muted">Пока нет: чат становится главным, когда ты пишешь в него первое сообщение.</div>
      )}
    </div>
  );
}

// ----- The panel

type PanelTab = "runs" | "roles";

function Panel() {
  const [data, setData] = useState<PanelState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<PanelTab>("runs");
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
  let body: ReactNode;
  if (error && !data) body = <div className="callout small" style={{ "--tone": "var(--bad)" } as CSSProperties}>{error}</div>;
  else if (!data) body = <div className="small muted">Загрузка…</div>;
  else if (tab === "runs") body = <RunsTab data={data} now={now} />;
  else body = <RolesTab data={data} />;

  return (
    <div className="stack" style={gap("12px")}>
      <div className="stack" style={gap("2px")}>
        <div className="strong ellipsis">{data?.focused?.displayName ?? "Roles"}</div>
        <div className="tiny muted ellipsis" title={data?.focused?.path ?? ""}>{data?.focused?.path ?? ""}</div>
      </div>
      <Segmented<PanelTab> value={tab} stretch options={[{ value: "runs", label: "Запуски" }, { value: "roles", label: "Роли" }]} onChange={setTab} />
      {error && data ? <div className="callout small" style={{ "--tone": "var(--bad)" } as CSSProperties}>{error}</div> : null}
      {body}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Panel />);
