import os
import subprocess
from collections.abc import Callable, Sequence
from datetime import datetime
from pathlib import Path

from agent_deck.executables import CLAUDE_EXECUTABLE, SHELL_EXECUTABLE
from agent_deck.one_shot_run import (
    OneShotRun,
    build_one_shot_script,
    default_runs_directory,
    stage_one_shot_run,
)

WINDOW_NAME = "agent-deck"
WINDOWS_TERMINAL_EXECUTABLE = "wt"
COMMAND_SEPARATOR = ";"
ESCAPED_COMMAND_SEPARATOR = "\\;"

CommandRunner = Callable[[Sequence[str]], object]


class WindowsTerminalNotFound(FileNotFoundError):
    """wt could not be started because Windows could not find it."""


def default_windows_apps_directory() -> Path:
    """Return the per-user folder where Windows Terminal installs its wt alias."""
    local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(local_app_data) / "Microsoft" / "WindowsApps"


def describe_missing_windows_terminal(windows_apps_directory: Path) -> str:
    """Explain why wt could not be found, telling a PATH problem apart from a missing install."""
    alias = windows_apps_directory / f"{WINDOWS_TERMINAL_EXECUTABLE}.exe"
    if alias.exists():
        return (
            f"{WINDOWS_TERMINAL_EXECUTABLE} is not on PATH. Windows Terminal is installed at "
            f"{alias}: add {windows_apps_directory} to your user PATH, then open a new terminal."
        )

    return (
        f"{WINDOWS_TERMINAL_EXECUTABLE} was not found: Windows Terminal is not installed "
        f"(expected {alias}). Install it from https://aka.ms/terminal."
    )


def escape_command_separators(argument: str) -> str:
    """Escape semicolons, which wt would otherwise read as the start of another command."""
    return argument.replace(COMMAND_SEPARATOR, ESCAPED_COMMAND_SEPARATOR)


def build_tab_command(directory: Path, shell_arguments: Sequence[str]) -> list[str]:
    """Build the wt command that opens a titled tab in the deck's window running the shell."""
    return [
        WINDOWS_TERMINAL_EXECUTABLE,
        "--window",
        WINDOW_NAME,
        "new-tab",
        "--startingDirectory",
        str(directory),
        "--title",
        directory.name or str(directory),
        "--suppressApplicationTitle",
        SHELL_EXECUTABLE,
        *(escape_command_separators(argument) for argument in shell_arguments),
    ]


def build_persistent_session_command(directory: Path) -> list[str]:
    """Build the command for a claude session in a shell that stays open after claude exits,
    so the tab closes when the user types exit."""
    return build_tab_command(directory, ["-NoExit", "-Command", CLAUDE_EXECUTABLE])


def build_one_shot_command(directory: Path, run: OneShotRun) -> list[str]:
    """Build the command for a tab that runs one prompt and closes itself when it succeeds."""
    return build_tab_command(directory, ["-Command", build_one_shot_script(run)])


def run_without_console(command: Sequence[str]) -> subprocess.Popen[bytes]:
    """Start a command without sharing the deck's console, which Textual owns."""
    return subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


class WindowsTerminalLauncher:
    """Opens Claude sessions in the deck's Windows Terminal window."""

    def __init__(
        self,
        run_command: CommandRunner = run_without_console,
        runs_directory: Path | None = None,
        clock: Callable[[], datetime] = datetime.now,
        windows_apps_directory: Path | None = None,
    ) -> None:
        self.run_command = run_command
        self.runs_directory = runs_directory or default_runs_directory()
        self.clock = clock
        self.windows_apps_directory = windows_apps_directory or default_windows_apps_directory()

    def launch(self, command: Sequence[str]) -> None:
        """Run a wt command, explaining a missing wt instead of passing on the bare WinError 2."""
        try:
            self.run_command(command)
        except FileNotFoundError as error:
            message = describe_missing_windows_terminal(self.windows_apps_directory)
            raise WindowsTerminalNotFound(message) from error

    def start_persistent_session(self, directory: Path) -> None:
        self.launch(build_persistent_session_command(directory))

    def start_one_shot_session(self, directory: Path, prompt: str) -> OneShotRun:
        run = stage_one_shot_run(directory, prompt, self.runs_directory, self.clock())
        try:
            self.launch(build_one_shot_command(directory, run))
        except OSError:
            run.prompt_file.unlink(missing_ok=True)
            run.record_file.unlink(missing_ok=True)
            raise

        return run
