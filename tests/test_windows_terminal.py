from collections.abc import Sequence
from pathlib import Path

import pytest

from agent_deck.app import AgentDeckApp
from agent_deck.one_shot_prompt_screen import OneShotPromptScreen
from agent_deck.session_action import SessionAction
from agent_deck.windows_terminal import (
    WINDOW_NAME,
    WindowsTerminalLauncher,
    build_persistent_session_command,
)

PROJECT = Path("C:/Users/someone/workspace/alpha")


def test_command_targets_the_deck_window_and_opens_a_tab():
    command = build_persistent_session_command(PROJECT)

    assert command[:4] == ["wt", "--window", WINDOW_NAME, "new-tab"]


def test_command_starts_in_the_chosen_directory():
    command = build_persistent_session_command(PROJECT)

    assert command[command.index("--startingDirectory") + 1] == str(PROJECT)


def test_command_titles_the_tab_after_the_directory_and_keeps_the_title():
    command = build_persistent_session_command(PROJECT)

    assert command[command.index("--title") + 1] == "alpha"
    assert "--suppressApplicationTitle" in command


def test_command_runs_claude_in_a_shell_that_stays_open():
    command = build_persistent_session_command(PROJECT)

    assert command[-4:] == ["pwsh", "-NoExit", "-Command", "claude"]


def test_drive_root_falls_back_to_the_full_path_as_the_title():
    root = Path("C:/")

    command = build_persistent_session_command(root)

    assert command[command.index("--title") + 1] == str(root)


def test_launcher_runs_the_built_command():
    commands: list[Sequence[str]] = []
    launcher = WindowsTerminalLauncher(commands.append)

    launcher.start_persistent_session(PROJECT)

    assert commands == [build_persistent_session_command(PROJECT)]


@pytest.fixture
def commands() -> list[Sequence[str]]:
    return []


async def test_start_session_action_opens_a_windows_terminal_tab(
    tmp_path: Path, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, WindowsTerminalLauncher(commands.append))
    async with app.run_test(size=(40, 30)) as pilot:
        app.handle_session_action(tmp_path, SessionAction.START_SESSION)
        await pilot.pause()

    assert commands == [build_persistent_session_command(tmp_path)]


async def test_one_shot_action_asks_for_a_prompt_before_opening_anything(
    tmp_path: Path, commands: list[Sequence[str]]
):
    app = AgentDeckApp(tmp_path, WindowsTerminalLauncher(commands.append, tmp_path / "runs"))
    async with app.run_test(size=(40, 30)) as pilot:
        app.handle_session_action(tmp_path, SessionAction.ONE_SHOT_PROMPT)
        await pilot.pause()

        assert isinstance(app.screen, OneShotPromptScreen)

    assert commands == []


async def test_missing_windows_terminal_is_reported_instead_of_crashing(tmp_path: Path):
    def wt_not_installed(command: Sequence[str]) -> None:
        raise FileNotFoundError("wt")

    app = AgentDeckApp(tmp_path, WindowsTerminalLauncher(wt_not_installed))
    async with app.run_test(size=(40, 30)) as pilot:
        app.handle_session_action(tmp_path, SessionAction.START_SESSION)
        await pilot.pause()

        assert app.is_running
