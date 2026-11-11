import json
import uuid
from datetime import datetime
from pathlib import Path

from agent_deck.one_shot_run import (
    OneShotRun,
    build_one_shot_script,
    default_runs_directory,
    quote_powershell_literal,
    stage_one_shot_run,
)

STARTED_AT = datetime(2026, 11, 5, 14, 30, 15, 123456)
SESSION_ID = "11111111-1111-1111-1111-111111111111"


def make_run(base: str = "C:/runs", name: str = "a") -> OneShotRun:
    return OneShotRun(
        prompt_file=Path(f"{base}/{name}.prompt.txt"),
        log_file=Path(f"{base}/{name}.log"),
        session_id=SESSION_ID,
        record_file=Path(f"{base}/{name}.run.json"),
        pid_file=Path(f"{base}/{name}.pid"),
        exit_file=Path(f"{base}/{name}.exit"),
    )


def test_quoting_wraps_a_value_in_single_quotes():
    assert quote_powershell_literal("a b") == "'a b'"


def test_quoting_doubles_embedded_single_quotes():
    assert quote_powershell_literal("it's") == "'it''s'"


def test_staging_writes_the_prompt_exactly(tmp_path: Path):
    prompt = "first line\nsecond line with 'quotes', \"doubles\"; and ünïcode"

    run = stage_one_shot_run(tmp_path / "alpha", prompt, tmp_path / "runs", STARTED_AT)

    assert run.prompt_file.read_text(encoding="utf-8") == prompt


def test_staging_creates_the_runs_directory(tmp_path: Path):
    runs_directory = tmp_path / "deep" / "runs"

    stage_one_shot_run(tmp_path / "alpha", "hello", runs_directory, STARTED_AT)

    assert runs_directory.is_dir()


def test_staged_files_are_named_by_time_and_directory(tmp_path: Path):
    run = stage_one_shot_run(tmp_path / "alpha", "hello", tmp_path / "runs", STARTED_AT)

    assert run.prompt_file.name == "20261105-143015-123456-alpha.prompt.txt"
    assert run.log_file.name == "20261105-143015-123456-alpha.log"


def test_unsafe_directory_name_characters_are_replaced_in_file_names(tmp_path: Path):
    run = stage_one_shot_run(tmp_path / "my project (v2)", "hi", tmp_path / "runs", STARTED_AT)

    assert run.log_file.name == "20261105-143015-123456-my_project__v2_.log"


def test_staging_writes_a_run_record(tmp_path: Path):
    run = stage_one_shot_run(
        tmp_path / "alpha",
        "hello",
        tmp_path / "runs",
        STARTED_AT,
        new_session_id=lambda: SESSION_ID,
    )

    assert json.loads(run.record_file.read_text(encoding="utf-8")) == {
        "sessionId": SESSION_ID,
        "directory": str(tmp_path / "alpha"),
        "startedAt": int(STARTED_AT.timestamp() * 1000),
    }
    assert run.session_id == SESSION_ID


def test_staging_generates_a_session_id_by_default(tmp_path: Path):
    run = stage_one_shot_run(tmp_path / "alpha", "hello", tmp_path / "runs", STARTED_AT)

    assert str(uuid.UUID(run.session_id)) == run.session_id


def test_run_files_share_the_stem(tmp_path: Path):
    run = stage_one_shot_run(tmp_path / "alpha", "hello", tmp_path / "runs", STARTED_AT)

    stem = "20261105-143015-123456-alpha"
    assert run.record_file.name == f"{stem}.run.json"
    assert run.pid_file.name == f"{stem}.pid"
    assert run.exit_file.name == f"{stem}.exit"
    assert run.log_file.name == f"{stem}.log"


def test_script_tags_reads_deletes_pipes_logs_and_reports_the_exit_code():
    run = make_run()

    script = build_one_shot_script(run)

    assert script == (
        "Set-Content -LiteralPath 'C:\\runs\\a.pid' -Value $PID; "
        "$prompt = Get-Content -Raw -Encoding utf8 -LiteralPath 'C:\\runs\\a.prompt.txt'; "
        "Remove-Item -LiteralPath 'C:\\runs\\a.prompt.txt'; "
        f"$prompt | claude -p --session-id '{SESSION_ID}' "
        "| Tee-Object -FilePath 'C:\\runs\\a.log'; "
        "$code = $LASTEXITCODE; "
        "Set-Content -LiteralPath 'C:\\runs\\a.exit' -Value $code; "
        "exit $code"
    )


def test_script_quotes_paths_containing_single_quotes():
    script = build_one_shot_script(make_run("C:/o'brien"))

    assert "'C:\\o''brien\\a.prompt.txt'" in script
    assert "'C:\\o''brien\\a.pid'" in script
    assert "'C:\\o''brien\\a.exit'" in script


def test_default_runs_directory_lives_under_local_app_data(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path))

    assert default_runs_directory() == tmp_path / "agent-deck" / "runs"


def test_default_runs_directory_falls_back_to_the_temp_directory(monkeypatch):
    monkeypatch.delenv("LOCALAPPDATA", raising=False)

    assert default_runs_directory().parts[-2:] == ("agent-deck", "runs")
