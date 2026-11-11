import os
import re
import tempfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from agent_deck.executables import CLAUDE_EXECUTABLE

RUNS_DIRECTORY_NAME = "agent-deck"
UNSAFE_FILE_NAME_CHARACTERS = re.compile(r"[^A-Za-z0-9._-]")


@dataclass(frozen=True)
class OneShotRun:
    """The files a one-shot run uses: the staged prompt, and where its output is kept."""

    prompt_file: Path
    log_file: Path


def default_runs_directory() -> Path:
    """Return where one-shot prompts are staged and their output logs are kept."""
    base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
    return Path(base) / RUNS_DIRECTORY_NAME / "runs"


def quote_powershell_literal(value: object) -> str:
    """Quote a value as a PowerShell single-quoted string, which does no expansion."""
    return "'" + str(value).replace("'", "''") + "'"


def stage_one_shot_run(
    directory: Path, prompt: str, runs_directory: Path, started_at: datetime
) -> OneShotRun:
    """Write the prompt to a file so it never has to survive command-line quoting."""
    runs_directory.mkdir(parents=True, exist_ok=True)
    directory_name = UNSAFE_FILE_NAME_CHARACTERS.sub("_", directory.name or "root")
    stem = f"{started_at:%Y%m%d-%H%M%S-%f}-{directory_name}"
    prompt_file = runs_directory / f"{stem}.prompt.txt"
    prompt_file.write_text(prompt, encoding="utf-8")
    return OneShotRun(prompt_file=prompt_file, log_file=runs_directory / f"{stem}.log")


def build_one_shot_script(run: OneShotRun) -> str:
    """Build the PowerShell that feeds the prompt to claude -p, logs the output and reports its
    exit code, so the tab closes on success and stays open on failure."""
    prompt_file = quote_powershell_literal(run.prompt_file)
    log_file = quote_powershell_literal(run.log_file)
    return (
        f"$prompt = Get-Content -Raw -Encoding utf8 -LiteralPath {prompt_file}; "
        f"Remove-Item -LiteralPath {prompt_file}; "
        f"$prompt | {CLAUDE_EXECUTABLE} -p | Tee-Object -FilePath {log_file}; "
        "exit $LASTEXITCODE"
    )
