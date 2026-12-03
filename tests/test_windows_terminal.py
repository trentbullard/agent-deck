from collections.abc import Sequence
from pathlib import Path

import pytest

from agent_deck.app import AgentDeckApp
from agent_deck.one_shot_prompt_screen import OneShotPromptScreen
from agent_deck.session_action import SessionAction
from agent_deck.windows_terminal import (
    WINDOW_NAME,
    WindowsTerminalLauncher,
    WindowsTerminalNotFound,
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


def wt_missing_from_path(command: Sequence[str]) -> None:
    """Fail the way CreateProcess does when wt cannot be found on PATH."""
    raise FileNotFoundError(2, "The system cannot find the file specified")


def test_missing_wt_that_is_installed_says_its_folder_is_not_on_path(tmp_path: Path):
    (tmp_path / "wt.exe").touch()
    launcher = WindowsTerminalLauncher(wt_missing_from_path, windows_apps_directory=tmp_path)

    with pytest.raises(WindowsTerminalNotFound) as caught:
        launcher.start_persistent_session(PROJECT)

    message = str(caught.value)
    assert str(tmp_path / "wt.exe") in message
    assert "not on PATH" in message


def test_missing_wt_that_is_not_installed_says_to_install_windows_terminal(tmp_path: Path):
    launcher = WindowsTerminalLauncher(wt_missing_from_path, windows_apps_directory=tmp_path)

    with pytest.raises(WindowsTerminalNotFound) as caught:
        launcher.start_persistent_session(PROJECT)

    assert "not installed" in str(caught.value)


def test_missing_wt_is_still_a_file_not_found_error():
    assert issubclass(WindowsTerminalNotFound, FileNotFoundError)


def test_missing_wt_is_explained_for_one_shot_runs_too(tmp_path: Path):
    launcher = WindowsTerminalLauncher(
        wt_missing_from_path, tmp_path / "runs", windows_apps_directory=tmp_path
    )

    with pytest.raises(WindowsTerminalNotFound):
        launcher.start_one_shot_session(tmp_path, "hello")


async def test_missing_wt_toast_explains_the_path_problem(tmp_path: Path):
    (tmp_path / "wt.exe").touch()
    launcher = WindowsTerminalLauncher(wt_missing_from_path, windows_apps_directory=tmp_path)
    app = AgentDeckApp(tmp_path, launcher)
    async with app.run_test(size=(40, 30)) as pilot:
        app.handle_session_action(tmp_path, SessionAction.START_SESSION)
        await pilot.pause()

        messages = [notification.message for notification in app._notifications]

    assert len(messages) == 1
    assert messages[0].startswith("Could not open Windows Terminal: ")
    assert "not on PATH" in messages[0]
