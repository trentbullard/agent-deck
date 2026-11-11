from pathlib import Path

from textual import on
from textual.app import App, ComposeResult
from textual.containers import Horizontal
from textual.widgets import Button

from agent_deck.context_menu import DirectoryContextMenu
from agent_deck.one_shot_prompt_screen import OneShotPromptScreen
from agent_deck.session_action import SessionAction
from agent_deck.windows_terminal import WindowsTerminalLauncher
from agent_deck.workspace_tree import WorkspaceDirectoryTree

REFRESH_BUTTON_ID = "refresh-tree"


class AgentDeckApp(App[None]):
    """A tall, narrow directory browser for launching Claude sessions."""

    TITLE = "Agent Deck"

    CSS = """
    #toolbar {
        height: 1;
        align-horizontal: right;
    }
    """

    def __init__(self, root: Path, launcher: WindowsTerminalLauncher | None = None) -> None:
        super().__init__()
        self.root_directory = root
        self.launcher = launcher or WindowsTerminalLauncher()

    def compose(self) -> ComposeResult:
        with Horizontal(id="toolbar"):
            refresh = Button("↻ Refresh", id=REFRESH_BUTTON_ID, compact=True)
            refresh.tooltip = "Rebuild the directory tree from disk"
            yield refresh
        yield WorkspaceDirectoryTree(self.root_directory)

    def on_mount(self) -> None:
        self.query_one(WorkspaceDirectoryTree).focus()

    @on(Button.Pressed, f"#{REFRESH_BUTTON_ID}")
    async def rebuild_tree(self) -> None:
        tree = self.query_one(WorkspaceDirectoryTree)
        await tree.rebuild()
        tree.focus()

    def on_workspace_directory_tree_context_menu_requested(
        self, message: WorkspaceDirectoryTree.ContextMenuRequested
    ) -> None:
        directory = message.path

        def handle_choice(action: SessionAction | None) -> None:
            if action is not None:
                self.handle_session_action(directory, action)

        self.push_screen(DirectoryContextMenu(message.screen_offset), handle_choice)

    def handle_session_action(self, directory: Path, action: SessionAction) -> None:
        if action is SessionAction.START_SESSION:
            self.start_persistent_session(directory)
            return

        self.ask_for_one_shot_prompt(directory)

    def start_persistent_session(self, directory: Path) -> None:
        try:
            self.launcher.start_persistent_session(directory)
        except OSError as error:
            self.notify(f"Could not open Windows Terminal: {error}", severity="error")
            return

        self.notify(f"Started session in {directory.name or directory}")

    def ask_for_one_shot_prompt(self, directory: Path) -> None:
        def handle_prompt(prompt: str | None) -> None:
            if prompt is not None:
                self.start_one_shot_session(directory, prompt)

        self.push_screen(OneShotPromptScreen(directory), handle_prompt)

    def start_one_shot_session(self, directory: Path, prompt: str) -> None:
        try:
            run = self.launcher.start_one_shot_session(directory, prompt)
        except OSError as error:
            self.notify(f"Could not start the one-shot run: {error}", severity="error")
            return

        self.notify(
            f"Running one-shot in {directory.name or directory}. Output log: {run.log_file}",
            timeout=10,
        )
