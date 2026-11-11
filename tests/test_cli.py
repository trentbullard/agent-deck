from pathlib import Path

from agent_deck.cli import resolve_root


def test_root_defaults_to_the_current_directory(monkeypatch, tmp_path: Path):
    monkeypatch.chdir(tmp_path)

    assert resolve_root(None) == tmp_path


def test_root_uses_the_given_directory(tmp_path: Path):
    assert resolve_root(str(tmp_path)) == tmp_path.resolve()
