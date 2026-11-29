# Карта архитектуры Moono Editor

Редактор поставляется как Windows x64 ZIP VSCodium с portable-профилем, поддержкой WSL и отдельным VSIX для Codex.

| Вопрос | Где смотреть |
| --- | --- |
| Как устроена основа редактора и почему выбрали VSCodium | [Журнал решений](../decisions.md#0001--основа-редактора-vscodium) |
| Откуда берётся Windows ZIP и как повторить сборку | [Скрипт упаковки](../../scripts/build_windows.py) и [команда запуска](../../README.md#сборка-windows-zip) |
| Где задаются раскладка и открытие терминала | [Настройки portable-профиля](../../packaging/windows/settings.json) и [расширение первого запуска](../../packaging/windows/startup/extension.js) |
| Как открываются папки WSL | [Команда и кнопка подключения](../../packaging/windows/startup/package.json), встроенный Open Remote – WSL и [порядок запуска](../../README.md#папки-wsl) |
| Как Codex подключается к окну | [Workspace-расширение](../../packaging/codex-bridge/extension.mjs) вычисляет путь к папке в Docker, запускает Codex в терминале и обслуживает Unix-сокет этого окна |
| Как MCP открывает файлы и оставляет комментарии | [STDIO-сервер](../../packaging/codex-bridge/editor-mcp.mjs) передаёт запросы [workspace-расширению](../../packaging/codex-bridge/workspace.mjs). [Хранилище](../../packaging/codex-bridge/comment-store.mjs) держит локальные записи по рабочим копиям |
| Какой интерфейс входит в первую версию | Изменение `add-minimal-windows-workspace` в [OpenSpec](../../openspec/changes/) |
| Что должно работать в реализованном редакторе | `openspec/specs/` после синхронизации реализованных изменений |
| Что запланировано или делается сейчас | `openspec/changes/`, по одному каталогу на изменение |
| Что сделали раньше и какие изменения требований приняли | `openspec/changes/archive/` и история Git |
| Как начать работу и проверить спецификацию | [AGENTS.md](../../AGENTS.md) и [README.md](../../README.md) |
