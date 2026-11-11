from collections.abc import Sequence
from datetime import datetime
from pathlib import Path

import pytest
from textual import events

from agent_deck.app import AgentDeckApp
from agent_deck.context_menu import DirectoryContextMenu
from agent_deck.one_shot_prompt_screen import OneShotPromptScreen, PromptTextArea
from agent_deck.windows_terminal import (
    WindowsTerminalLauncher,
    build_one_shot_command,
    build_persistent_session_command,
    escape_command_separators,
)
from agent_deck.workspace_tree import RIGHT_MOUSE_BUTTON, WorkspaceDirectoryTree

NOW = datetime(2026, 11, 5, 9, 0, 0, 1)


@pytest.fixture
def commands() -> list[Sequence[str]]:
    return []


@pytest.fixture
def project(tmp_path: Path) -> Path:
    directory = tmp_path / "alpha"
    directory.mkdir()
    return directory


@pytest.fixture
def launcher(commands: list[Sequence[str]], tmp_path: Path) -> WindowsTerminalLauncher:
    return WindowsTerminalLauncher(commands.append, tmp_path / "runs", lambda: NOW)


def test_semicolons_are_escaped_so_wt_does_not_split_the_command():
    assert escape_command_separators("a; b;c") == "a\\; b\\;c"


def test_one_shot_command_escapes_the_script_separators(project: Path, launcher):
    run = launcher.start_one_shot_session(project, "hello")

    command = build_one_shot_command(project, run)

    assert ";" not in "".join(command).replace("\\;", "")


def test_one_shot_command_does_not_keep_the_shell_open(project: Path, launcher):
    run = launcher.start_one_shot_session(project, "hello")

    command = build_one_shot_command(project, run)

    assert "-NoExit" not in command
    assert command[command.index("pwsh") + 1] == "-Command"


def test_persistent_command_is_unaffected_by_separator_escaping(project: Path):
    assert build_persistent_session_command(project)[-4:] == [
        "pwsh",
        "-NoExit",
        "-Command",
        "claude",
    ]


def test_launcher_stages_the_prompt_and_runs_one_command(
    project: Path, launcher, commands: list[Sequence[str]]
):
    run = launcher.start_one_shot_session(project, "multi\nline prompt")

    assert run.prompt_file.read_text(encoding="utf-8") == "multi\nline prompt"
    assert commands == [build_one_shot_command(project, run)]


def test_launcher_removes_the_staged_prompt_when_the_launch_fails(project: Path, tmp_path: Path):
    def wt_not_installed(command: Sequence[str]) -> None:
        raise FileNotFoundError("wt")

    launcher = WindowsTerminalLauncher(wt_not_installed, tmp_path / "runs", lambda: NOW)

    with pytest.raises(FileNotFoundError):
        launcher.start_one_shot_session(project, "secret prompt")

    assert list((tmp_path / "runs").glob("*.prompt.txt")) == []


def test_launcher_removes_the_run_record_when_the_launch_fails(project: Path, tmp_path: Path):
    def wt_not_installed(command: Sequence[str]) -> None:
        raise FileNotFoundError("wt")

    launcher = WindowsTerminalLauncher(wt_not_installed, tmp_path / "runs", lambda: NOW)

    with pytest.raises(FileNotFoundError):
        launcher.start_one_shot_session(project, "secret prompt")

    # A record left behind would show on the map as a failed one-shot that never ran.
    assert list((tmp_path / "runs").glob("*.run.json")) == []


async def open_prompt_screen(pilot, tree: WorkspaceDirectoryTree) -> None:
    tree.root.expand()
    await pilot.pause()
    await pilot.click(WorkspaceDirectoryTree, offset=(4, 1), button=RIGHT_MOUSE_BUTTON)
    await pilot.pause()
    assert isinstance(pilot.app.screen, DirectoryContextMenu)
    await pilot.press("down", "enter")
    await pilot.pause()
    assert isinstance(pilot.app.screen, OneShotPromptScreen)


async def test_prompt_box_has_the_cursor_focused(tmp_path: Path, project: Path, launcher):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        assert isinstance(app.focused, PromptTextArea)


async def test_typing_a_prompt_and_pressing_enter_runs_it(
    tmp_path: Path, project: Path, launcher, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        await pilot.press(*"fix it")
        await pilot.press("enter")
        await pilot.pause()

        prompt_files = list((tmp_path / "runs").glob("*.prompt.txt"))
        assert [file.read_text(encoding="utf-8") for file in prompt_files] == ["fix it"]
        assert len(commands) == 1
        assert not isinstance(app.screen, OneShotPromptScreen)


async def test_pasted_multi_line_text_is_kept_whole(
    tmp_path: Path, project: Path, launcher, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        app.post_message(events.Paste("line one\nline two"))
        await pilot.pause()
        await pilot.press("enter")
        await pilot.pause()

        prompt_files = list((tmp_path / "runs").glob("*.prompt.txt"))
        assert [file.read_text(encoding="utf-8") for file in prompt_files] == ["line one\nline two"]


async def test_ctrl_j_inserts_a_new_line_instead_of_submitting(
    tmp_path: Path, project: Path, launcher, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        await pilot.press("a", "ctrl+j", "b")
        await pilot.pause()

        assert app.screen.query_one(PromptTextArea).text == "a\nb"
        assert commands == []


async def test_enter_on_an_empty_prompt_keeps_the_box_open(
    tmp_path: Path, project: Path, launcher, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        await pilot.press("enter")
        await pilot.pause()

        assert isinstance(app.screen, OneShotPromptScreen)
        assert commands == []


async def test_escape_cancels_without_running_anything(
    tmp_path: Path, project: Path, launcher, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        await pilot.press("x", "escape")
        await pilot.pause()

        assert not isinstance(app.screen, OneShotPromptScreen)
        assert commands == []
        assert not (tmp_path / "runs").exists()


async def test_a_failed_launch_is_reported_instead_of_crashing(tmp_path: Path, project: Path):
    def wt_not_installed(command: Sequence[str]) -> None:
        raise FileNotFoundError("wt")

    launcher = WindowsTerminalLauncher(wt_not_installed, tmp_path / "runs", lambda: NOW)
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        await open_prompt_screen(pilot, app.query_one(WorkspaceDirectoryTree))

        await pilot.press(*"go")
        await pilot.press("enter")
        await pilot.pause()

        assert app.is_running
