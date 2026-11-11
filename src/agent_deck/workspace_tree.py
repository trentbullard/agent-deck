from collections.abc import Iterable
from pathlib import Path

from textual import events
from textual.geometry import Offset
from textual.message import Message
from textual.widgets import DirectoryTree

RIGHT_MOUSE_BUTTON = 3
EXCLUDED_DIRECTORY_NAMES = frozenset({"node_modules"})
LISTED_HIDDEN_DIRECTORY_NAMES = frozenset({".worktrees"})


def is_listed_directory(path: Path) -> bool:
    """Return whether a path belongs in the tree: a non-excluded, visible or allowlisted dir."""
    if path.name.startswith(".") and path.name not in LISTED_HIDDEN_DIRECTORY_NAMES:
        return False

    if path.name in EXCLUDED_DIRECTORY_NAMES:
        return False

    return path.is_dir()


class WorkspaceDirectoryTree(DirectoryTree):
    """A directories-only tree that loads one level at a time and reports right-clicks."""

    class ContextMenuRequested(Message):
        """Posted when the user right-clicks a directory."""

        def __init__(self, path: Path, screen_offset: Offset) -> None:
            super().__init__()
            self.path = path
            self.screen_offset = screen_offset

    async def on_mount(self) -> None:
        await self.reload()
        self.root.collapse()

    async def rebuild(self) -> None:
        """Re-read directories from disk, keeping expanded ones open and a collapsed root shut."""
        root_was_expanded = self.root.is_expanded
        await self.reload()
        if not root_was_expanded:
            self.root.collapse()

    def filter_paths(self, paths: Iterable[Path]) -> list[Path]:
        return [path for path in paths if is_listed_directory(path)]

    def on_click(self, event: events.Click) -> None:
        if event.button != RIGHT_MOUSE_BUTTON:
            return

        event.prevent_default()
        event.stop()
        line = event.style.meta.get("line")
        if line is None:
            return

        node = self.get_node_at_line(line)
        if node is None or node.data is None:
            return

        self.cursor_line = line
        self.post_message(self.ContextMenuRequested(node.data.path, event.screen_offset))
