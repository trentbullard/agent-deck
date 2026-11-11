import webbrowser
from collections.abc import Callable
from pathlib import Path

from textual import on
from textual.app import App, ComposeResult
from textual.containers import Horizontal
from textual.widgets import Button

from agent_deck.context_menu import DirectoryContextMenu
from agent_deck.map_service import MapService, MapUnavailable
from agent_deck.one_shot_prompt_screen import OneShotPromptScreen
from agent_deck.session_action import SessionAction
from agent_deck.windows_terminal import WindowsTerminalLauncher
from agent_deck.workspace_tree import WorkspaceDirectoryTree

REFRESH_BUTTON_ID = "refresh-tree"
MAP_BUTTON_ID = "open-map"
MAP_POLL_SECONDS = 2.0
MAP_STATUS_GROUP = "map-status"
MAP_OPEN_GROUP = "map-open"
MAP_LABEL = "Map"
MAP_OPEN_LABEL = "● Map"


class AgentDeckApp(App[None]):
    """A tall, narrow directory browser for launching Claude sessions."""

    TITLE = "Agent Deck"

    CSS = """
    #toolbar {
        height: 1;
        align-horizontal: right;
    }
    """

    def __init__(
        self,
        root: Path,
        launcher: WindowsTerminalLauncher | None = None,
        map_service: MapService | None = None,
        open_browser: Callable[[str], object] = webbrowser.open,
    ) -> None:
        super().__init__()
        self.root_directory = root
        self.launcher = launcher or WindowsTerminalLauncher()
        self.map_service = map_service
        self.open_browser = open_browser

    def compose(self) -> ComposeResult:
        with Horizontal(id="toolbar"):
            refresh = Button("↻ Refresh", id=REFRESH_BUTTON_ID, compact=True)
            refresh.tooltip = "Rebuild the directory tree from disk"
            yield refresh
            map_button = Button(MAP_LABEL, id=MAP_BUTTON_ID, compact=True)
            map_button.tooltip = "Open the session map in your browser"
            yield map_button
        yield WorkspaceDirectoryTree(self.root_directory)

    def on_mount(self) -> None:
        self.query_one(WorkspaceDirectoryTree).focus()
        if self.map_service is not None:
            self.run_worker(self.start_map_service, thread=True, group="map-start")
            self.set_interval(MAP_POLL_SECONDS, self.poll_map_status)

    def on_unmount(self) -> None:
        if self.map_service is not None:
            self.map_service.stop()

    def start_map_service(self) -> None:
        assert self.map_service is not None
        try:
            self.map_service.ensure_running()
        except MapUnavailable:
            pass  # the reason is reported when Map is clicked

    def poll_map_status(self) -> None:
        self.run_worker(self.read_map_status, thread=True, group=MAP_STATUS_GROUP, exclusive=True)

    def read_map_status(self) -> None:
        assert self.map_service is not None
        status = self.map_service.status()
        label = MAP_OPEN_LABEL if status is not None and status.clients > 0 else MAP_LABEL
        self.call_from_thread(self.show_map_label, label)

    def show_map_label(self, label: str) -> None:
        self.query_one(f"#{MAP_BUTTON_ID}", Button).label = label

    @on(Button.Pressed, f"#{MAP_BUTTON_ID}")
    def open_map(self) -> None:
        if self.map_service is None:
            self.notify("Map is not available in this session")
            return
        if any(w.group == MAP_OPEN_GROUP and not w.is_finished for w in self.workers):
            return  # the previous click is still starting the map; one browser tab is enough
        self.run_worker(self.open_map_in_browser, thread=True, group=MAP_OPEN_GROUP)

    def open_map_in_browser(self) -> None:
        assert self.map_service is not None
        try:
            status = self.map_service.ensure_running()
        except MapUnavailable as error:
            self.call_from_thread(self.notify, f"Map unavailable: {error}", severity="error")
            return
        if status.clients > 0:
            self.call_from_thread(self.notify, "Map is already open in your browser")
            return
        self.open_browser(self.map_service.url)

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
