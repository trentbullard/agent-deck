import argparse
from collections.abc import Sequence
from pathlib import Path

from agent_deck.app import AgentDeckApp


def resolve_root(argument: str | None) -> Path:
    """Return the directory the tree is rooted at: the argument if given, else the current one."""
    return Path(argument).resolve() if argument else Path.cwd()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="deck", description="Launch Claude sessions by directory."
    )
    parser.add_argument("root", nargs="?", help="directory to root the tree at (default: current)")
    arguments = parser.parse_args(argv)
    AgentDeckApp(resolve_root(arguments.root)).run()
    return 0
