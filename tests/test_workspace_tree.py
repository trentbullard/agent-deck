from pathlib import Path

import pytest

from agent_deck.app import REFRESH_BUTTON_ID, AgentDeckApp
from agent_deck.context_menu import DirectoryContextMenu
from agent_deck.session_action import SessionAction
from agent_deck.workspace_tree import (
    RIGHT_MOUSE_BUTTON,
    WorkspaceDirectoryTree,
    is_listed_directory,
)

FIRST_CHILD_LINE = 1


class RecordingDeckApp(AgentDeckApp):
    def __init__(self, root: Path) -> None:
        super().__init__(root)
        self.requested: list[tuple[Path, SessionAction]] = []

    def handle_session_action(self, directory: Path, action: SessionAction) -> None:
        self.requested.append((directory, action))


@pytest.fixture
def workspace(tmp_path: Path) -> Path:
    (tmp_path / "alpha" / "src").mkdir(parents=True)
    (tmp_path / "beta").mkdir()
    (tmp_path / "node_modules").mkdir()
    (tmp_path / ".git").mkdir()
    (tmp_path / "readme.txt").write_text("not a directory")
    return tmp_path


def child_labels(tree: WorkspaceDirectoryTree) -> list[str]:
    return [str(child.label) for child in tree.root.children]


def test_visible_directory_is_listed(workspace: Path):
    assert is_listed_directory(workspace / "alpha")


def test_file_is_not_listed(workspace: Path):
    assert not is_listed_directory(workspace / "readme.txt")


def test_node_modules_is_not_listed(workspace: Path):
    assert not is_listed_directory(workspace / "node_modules")


def test_hidden_directory_is_not_listed(workspace: Path):
    assert not is_listed_directory(workspace / ".git")


def test_worktrees_directory_is_listed(workspace: Path):
    (workspace / ".worktrees").mkdir()

    assert is_listed_directory(workspace / ".worktrees")


async def test_tree_starts_collapsed_at_the_root(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        await pilot.pause()
        tree = pilot.app.query_one(WorkspaceDirectoryTree)

        assert not tree.root.is_expanded


async def test_expanding_root_lists_only_visible_directories(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()

        assert child_labels(tree) == ["alpha", "beta"]


async def test_expanding_root_lists_the_worktrees_directory(workspace: Path):
    (workspace / ".worktrees" / "feature-x").mkdir(parents=True)

    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()

        assert child_labels(tree) == [".worktrees", "alpha", "beta"]


async def test_children_are_not_loaded_until_their_parent_expands(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        alpha = tree.root.children[0]

        assert not alpha.children

        alpha.expand()
        await pilot.pause()

        assert [str(child.label) for child in alpha.children] == ["src"]


async def test_left_click_toggles_a_directory(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        alpha = tree.root.children[0]

        await pilot.click(WorkspaceDirectoryTree, offset=(4, FIRST_CHILD_LINE))
        await pilot.pause()

        assert alpha.is_expanded


async def test_right_click_opens_the_menu_without_toggling(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        alpha = tree.root.children[0]

        await pilot.click(
            WorkspaceDirectoryTree, offset=(4, FIRST_CHILD_LINE), button=RIGHT_MOUSE_BUTTON
        )
        await pilot.pause()

        assert isinstance(pilot.app.screen, DirectoryContextMenu)
        assert not alpha.is_expanded


async def test_choosing_start_session_requests_it_for_the_clicked_directory(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()

        await pilot.click(
            WorkspaceDirectoryTree, offset=(4, FIRST_CHILD_LINE), button=RIGHT_MOUSE_BUTTON
        )
        await pilot.pause()
        await pilot.press("enter")
        await pilot.pause()

        assert pilot.app.requested == [(workspace / "alpha", SessionAction.START_SESSION)]


async def test_choosing_one_shot_prompt_requests_it(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()

        await pilot.click(
            WorkspaceDirectoryTree, offset=(4, FIRST_CHILD_LINE), button=RIGHT_MOUSE_BUTTON
        )
        await pilot.pause()
        await pilot.press("down", "enter")
        await pilot.pause()

        assert pilot.app.requested == [(workspace / "alpha", SessionAction.ONE_SHOT_PROMPT)]


async def test_escape_closes_the_menu_without_requesting_anything(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()

        await pilot.click(
            WorkspaceDirectoryTree, offset=(4, FIRST_CHILD_LINE), button=RIGHT_MOUSE_BUTTON
        )
        await pilot.pause()
        await pilot.press("escape")
        await pilot.pause()

        assert not isinstance(pilot.app.screen, DirectoryContextMenu)
        assert pilot.app.requested == []


async def test_refresh_button_shows_a_directory_created_after_loading(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        (workspace / "gamma").mkdir()

        await pilot.click(f"#{REFRESH_BUTTON_ID}")
        await pilot.pause()

        assert child_labels(tree) == ["alpha", "beta", "gamma"]


async def test_refresh_button_drops_a_directory_removed_after_loading(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        (workspace / "beta").rmdir()

        await pilot.click(f"#{REFRESH_BUTTON_ID}")
        await pilot.pause()

        assert child_labels(tree) == ["alpha"]


async def test_refresh_keeps_expanded_directories_expanded(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        tree = pilot.app.query_one(WorkspaceDirectoryTree)
        tree.root.expand()
        await pilot.pause()
        tree.root.children[0].expand()
        await pilot.pause()
        (workspace / "alpha" / "docs").mkdir()

        await pilot.click(f"#{REFRESH_BUTTON_ID}")
        await pilot.pause()
        alpha = tree.root.children[0]

        assert alpha.is_expanded
        assert [str(child.label) for child in alpha.children] == ["docs", "src"]


async def test_refresh_keeps_a_collapsed_root_collapsed(workspace: Path):
    async with RecordingDeckApp(workspace).run_test(size=(40, 30)) as pilot:
        await pilot.pause()
        tree = pilot.app.query_one(WorkspaceDirectoryTree)

        await pilot.click(f"#{REFRESH_BUTTON_ID}")
        await pilot.pause()

        assert not tree.root.is_expanded
