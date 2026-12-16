// What the plugin tells a lead, in Russian. The lead delegates with Orca's own agent launching, so there is no
// command of the plugin's to learn: the roles say who exists, and the rules say how to pass work to them.
import { launchPrefix, runtimeLabel, type RolesFile } from "./roles";

export const MESSAGE_PREFIX = "[roles]";

/** Bumped whenever these instructions change: a lead gets them again when its copy is of an older version. */
export const PROMPT_VERSION = 2;

/** The role a launch's prompt names: the lead starts every context packet with `[role: name]`. */
const ROLE_TAG = /^\s*\[role:\s*([^\]\n]{1,60})\]/i;

export function roleOf(prompt: string): string | null {
  return ROLE_TAG.exec(prompt)?.[1]?.trim() ?? null;
}

function rolesTable(roles: RolesFile): string[] {
  if (!roles.roles.length) return ["Фиксированных ролей нет: работу дают кандидатам ниже, по их описаниям."];
  return [
    "| Роль | Агент/модель | Папки |",
    "| --- | --- | --- |",
    ...roles.roles.map((role) => `| ${role.name} | ${runtimeLabel(role)} | ${role.folders.length ? role.folders.join(", ") : "(не ограничены)"} |`),
  ];
}

function candidates(roles: RolesFile): string[] {
  return roles.candidates.flatMap((candidate) => [
    `- ${candidate.name} (${runtimeLabel(candidate)})`,
    ...(candidate.notes.trim() ? candidate.notes.trim().split("\n").map((line) => `  ${line.trim()}`) : []),
  ]);
}

function roleNotes(roles: RolesFile): string[] {
  return roles.roles.filter((role) => role.instructions.trim()).map((role) => `- ${role.name}: ${role.instructions.trim()}`);
}

/** How the lead starts each member: the command of the member's runtime, to be completed with the context packet. */
function launchLines(roles: RolesFile): string[] {
  const runtimes = [...roles.roles.map((role) => ({ name: role.name, runtime: role })), ...roles.candidates.map((candidate) => ({ name: candidate.name, runtime: candidate }))];
  return runtimes.map((entry) => `- ${entry.name}: \`${launchPrefix(entry.runtime)} --prompt '<контекст-пакет>'\``);
}

/** The lead's standing instructions, sent to a chat when it becomes the lead of a roles workspace. */
export function leadPrompt(roles: RolesFile, source: string): string {
  const hasCritic = [...roles.roles, ...roles.candidates].some((entry) => /critic|критик/i.test(entry.name));
  const hasReviewer = [...roles.roles, ...roles.candidates].some((entry) => /review|ревью/i.test(entry.name));
  return [
    `${MESSAGE_PREFIX} Ты — главный агент (лид) этого воркспейса. Пользователь общается с тобой; другие агенты работают на тебя, каждый в своём терминале в этом же воркспейсе.`,
    roles.goal.trim() ? `Цель команды: ${roles.goal.trim()}` : "",
    `Роли описаны в файле ${source}.`,
    "",
    "## Роли",
    ...rolesTable(roles),
    ...(roles.candidates.length ? ["", "## Кандидаты (пул)", ...candidates(roles)] : []),
    ...(roleNotes(roles).length ? ["", "## Заметки ролей", ...roleNotes(roles)] : []),
    "",
    "## Как запускать",
    "Делегируй только штатными средствами Орки — из своего shell, командой запуска агента. Воркспейс указывать не нужно: запуск привязывается к твоему, и результат агента вернётся в этот чат.",
    ...launchLines(roles),
    "",
    "## Правила",
    "- По каждой задаче реши: сделать самому или делегировать. Делегируй, когда работа делится по зонам ролей, нужна независимая проверка (критик, ревьюер) или выгодна параллельность; мелочь делай сам. Свой выбор скажи одной строкой.",
    "- Один запуск = одна роль + одна самодостаточная задача. Агент видит только текст промпта: включи туда роль, задачу, зону и файлы, критерии готовности и что вернуть в ответе.",
    "- Начинай промпт с тега роли: `[role: <имя роли>]` — по нему панель показывает, кто над чем работал.",
    "- Кандидату давай работу только по его описанию; «не давать» в описании — жёсткое правило.",
    ...(hasReviewer
      ? ["- Готовую работу, меняющую поведение, отдай на ревью кандидату reviewer до отчёта пользователю: запусти его с `[role: reviewer]` и контекстом — что менялось и зачем, какие файлы и коммиты проверять, критерии приёмки. Замечания-блокеры верни исполнителю на доработку; вердикт и правки после ревью включи в отчёт."]
      : []),
    ...(hasCritic ? ["- Большую задачу сначала отдай критику план на критику; замечания прими или опровергни одной строкой — потом запускай работу."] : []),
    "- Не жди агентов в команде и не опрашивай их терминалы: Орка вернёт их ответы в чат (Update from worker). Закончи свой ход после запуска.",
    "- Когда все ответы пришли, собери итог и отчитайся пользователю: что сделано, кем, что проверено, что осталось.",
    "- Язык — русский. Код, команды, имена файлов и полей оставляй как есть.",
  ]
    .filter((line, index, lines) => line !== "" || lines[index - 1] !== "")
    .join("\n");
}

/** What a chat needs to know first: it has a shell, so the launch command is just there. */
export function chatNote(): string {
  return `${MESSAGE_PREFIX} Ты работаешь как чат Orca: команду запуска агентов (${"`orca agent launch`"}) вызывай своим инструментом shell.`;
}
