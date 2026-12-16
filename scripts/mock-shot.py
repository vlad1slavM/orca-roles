#!/usr/bin/env python3
"""Renders the built panel with made-up data in headless Chrome, to look at the layout without a live workspace.

Usage: scripts/mock-shot.py [--out shot.png] [--width 477] [--height 1400] [--open N]
Needs Google Chrome; builds dist/ first (`npm run build`).
"""
import argparse
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

parser = argparse.ArgumentParser()
parser.add_argument("--out", default="/tmp/roles-mock.png")
parser.add_argument("--width", type=int, default=477)
parser.add_argument("--height", type=int, default=1400)
parser.add_argument("--panel-width", type=int, default=471, help="the width Orca gives the panel")
parser.add_argument("--open", type=int, default=-1, help="index of the launch row to open")
args = parser.parse_args()

html = (ROOT / "dist" / "panel.html").read_text()
css = re.search(r"<style>(.*?)</style>", html, re.S).group(1)
js = re.search(r"<script>(.*?)</script>", html, re.S).group(1)


def stamp(hour, minute, second):
    return "2026-12-14T%02d:%02d:%02d.000Z" % (hour, minute, second)


def iso(seconds):
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return stamp(hours, minutes, secs)


def launch(index, role, agent, model, state, seconds, prompt, output, kind="terminal"):
    start = 21 * 3600 + 25 * 60 + index * 64
    end = start + seconds if state == "done" else None
    return {
        "id": "term_%d" % index, "kind": kind, "workspaceId": "folder:1", "workspacePath": "/Users/vladislav/work/crm_projects",
        "agent": agent, "model": model, "title": None, "sessionId": None, "command": "orca agent launch",
        "prompt": prompt, "role": role, "by": "lead", "leadId": "structured-agent-session-x", "state": state,
        "startedAt": iso(start), "endedAt": iso(end) if end else None,
        "output": output,
    }


lead = {"terminalId": "structured-agent-session-x", "workspaceId": "folder:1", "path": "/Users/vladislav/work/crm_projects", "teamName": "crm",
        "rolesFile": "/Users/vladislav/work/crm_projects/.agents/teams/crm.team.json", "adoptedAt": stamp(20, 46, 0), "state": "working",
        "sessionId": None, "title": "Причины неактуальности: разбор полей"}
state = {
    "focused": {"workspaceId": "folder:1", "path": "/Users/vladislav/work/crm_projects", "displayName": "Конверсия по причине не акта"},
    "rolesFile": {"file": "/x/.agents/teams/crm.team.json", "roles": {"version": 1, "name": "crm", "goal": "", "lead": {"agent": "opencode"}, "roles": [], "candidates": []}},
    "leads": [lead, dict(lead, terminalId="structured-agent-session-y", adoptedAt=stamp(21, 4, 0), state="idle", title="Второй чат")],
    "launches": [
        launch(1, "backend", "codex", None, "done", 212, "[role: backend] Задача: разобрать, откуда в API приходят поля скриптов 2.0.\nЗона: victorycrm-wepapp/src/modules/crm/scripts_v2/.\nКритерии: список полей с указанием источника, файлы и строки.\nВерни: краткий отчёт со ссылками на код.",
               "Разобрал модуль scripts_v2: поля приходят из questionnaire.json, собираются в build_answer_name.\n1. answer.name — склейка полей анкеты\n2. apiresults2.name — заполняется из разделённых полей\n3. Отсутствующие поля не блокируют отправку\n\nПроверил тестами crm_script_tests.py — 42 passed."),
        launch(2, "frontend", "codex", None, "done", 184, "[role: frontend] Задача: найти, где интерфейс показывает ответ скрипта.\nЗона: frontend/src/modules/scripts-v2/.\nВерни: список компонентов с путями.",
               "Нашёл: ScriptWorkspace/, AutoQuestionnaire.tsx, хук useScriptRun.ts. Ответ скрипта собирается из answer.name; раздельных полей в интерфейсе нет."),
        launch(3, "critic", "codex", None, "working", 95, "[role: critic] План: (1) backend добавляет маппинг полей, (2) frontend показывает раздельные поля, (3) миграция без даунтайма.\nПокритикуй план: риски, дыры, пропущенные зависимости.", None),
        launch(4, "reviewer", "opencode", "zai/glm-5.3", "done", 60, "[role: reviewer] Проверь diff ветки feature/scripts2-fields: регрессии, границы, тесты.",
               "Два замечания:\n1. (блокер) миграция меняет тип колонки без отката\n2. (мелочь) нет теста на пустую анкету", "chat"),
        launch(5, "backend", "codex", None, "done", 140, "[role: backend] Доработка по ревью: добавить порядок отката миграции и тест на пустую анкету.",
               "Добавил downgrade() в миграцию и тест test_empty_questionnaire. Все тесты зелёные: 44 passed."),
    ],
}
opener = "" if args.open < 0 else '<script>setTimeout(function(){ var rows = document.querySelectorAll(".handoff .row[title]"); if (rows[%d]) rows[%d].click(); }, 400);</script>' % (args.open, args.open)
bridge = ('{ api: { major: 1, minor: 9 }, locale: "ru-RU", plugin: { request: async function () { return '
          + json.dumps(state, ensure_ascii=False) + '; }, on: function () { return { dispose: function () {} }; } } }')
# Headless Chrome's window is at least 500 px wide, and a screenshot of it is cropped: hold the panel to the width
# Orca gives it so the layout is judged at the real size.
page = ('<!doctype html><html class="dark"><head><meta charset="utf-8"><style>' + css + '\nhtml, body { width: ' + str(args.panel_width) + 'px; overflow-x: hidden; }</style>\n<script>\nwindow.orca = ' + bridge
        + ';\n</script></head><body><div id="root"></div><script>' + js + '</script>\n' + opener + '\n</body></html>')
pathlib.Path("/tmp/roles-mock.html").write_text(page)
result = subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=%d,%d" % (args.width, args.height),
                         "--virtual-time-budget=4000", "--screenshot=" + args.out, "file:///tmp/roles-mock.html"], capture_output=True, text=True)
if not pathlib.Path(args.out).exists():
    sys.exit("no screenshot: " + result.stderr[-400:])
print("saved", args.out)
