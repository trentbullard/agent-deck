import json
import os
import re
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from agent_deck.executables import CLAUDE_EXECUTABLE

RUNS_DIRECTORY_NAME = "agent-deck"
UNSAFE_FILE_NAME_CHARACTERS = re.compile(r"[^A-Za-z0-9._-]")


@dataclass(frozen=True)
class OneShotRun:
    """The files a one-shot run uses: the staged prompt, where its output is kept, and the
    session id and record/pid/exit files the session map reads to find the run."""

    prompt_file: Path
    log_file: Path
    session_id: str
    record_file: Path
    pid_file: Path
    exit_file: Path


def default_runs_directory() -> Path:
    """Return where one-shot prompts are staged and their output logs are kept."""
    base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
    return Path(base) / RUNS_DIRECTORY_NAME / "runs"


def quote_powershell_literal(value: object) -> str:
    """Quote a value as a PowerShell single-quoted string, which does no expansion."""
    return "'" + str(value).replace("'", "''") + "'"


def stage_one_shot_run(
    directory: Path,
    prompt: str,
    runs_directory: Path,
    started_at: datetime,
    new_session_id: Callable[[], str] = lambda: str(uuid.uuid4()),
) -> OneShotRun:
    """Write the prompt to a file so it never has to survive command-line quoting, and a run
    record so the session map can tie the run to its transcript even if it dies instantly."""
    runs_directory.mkdir(parents=True, exist_ok=True)
    directory_name = UNSAFE_FILE_NAME_CHARACTERS.sub("_", directory.name or "root")
    stem = f"{started_at:%Y%m%d-%H%M%S-%f}-{directory_name}"
    prompt_file = runs_directory / f"{stem}.prompt.txt"
    prompt_file.write_text(prompt, encoding="utf-8")
    run = OneShotRun(
        prompt_file=prompt_file,
        log_file=runs_directory / f"{stem}.log",
        session_id=new_session_id(),
        record_file=runs_directory / f"{stem}.run.json",
        pid_file=runs_directory / f"{stem}.pid",
        exit_file=runs_directory / f"{stem}.exit",
    )
    record = {
        "sessionId": run.session_id,
        "directory": str(directory.absolute()),
        "startedAt": int(started_at.timestamp() * 1000),
    }
    run.record_file.write_text(json.dumps(record), encoding="utf-8")
    return run


def build_one_shot_script(run: OneShotRun) -> str:
    """Build the PowerShell that records its pid, feeds the prompt to claude -p under the run's
    session id, logs the output and records the exit code, then exits with it so the tab closes
    on success and stays open on failure."""
    prompt_file = quote_powershell_literal(run.prompt_file)
    log_file = quote_powershell_literal(run.log_file)
    pid_file = quote_powershell_literal(run.pid_file)
    exit_file = quote_powershell_literal(run.exit_file)
    session_id = quote_powershell_literal(run.session_id)
    return (
        f"Set-Content -LiteralPath {pid_file} -Value $PID; "
        f"$prompt = Get-Content -Raw -Encoding utf8 -LiteralPath {prompt_file}; "
        f"Remove-Item -LiteralPath {prompt_file}; "
        f"$prompt | {CLAUDE_EXECUTABLE} -p --session-id {session_id} "
        f"| Tee-Object -FilePath {log_file}; "
        "$code = $LASTEXITCODE; "
        f"Set-Content -LiteralPath {exit_file} -Value $code; "
        "exit $code"
    )
