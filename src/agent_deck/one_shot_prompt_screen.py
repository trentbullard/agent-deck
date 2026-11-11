from pathlib import Path

from textual import events
from textual.app import ComposeResult
from textual.binding import Binding
from textual.containers import Vertical
from textual.message import Message
from textual.screen import ModalScreen
from textual.widgets import Label, TextArea


class PromptTextArea(TextArea):
    """A multi-line box where Enter submits and Ctrl+J starts a new line; pasting keeps newlines."""

    class Submitted(Message):
        """Posted when the user presses Enter."""

    def on_key(self, event: events.Key) -> None:
        if event.key == "enter":
            event.prevent_default()
            event.stop()
            self.post_message(self.Submitted())
        elif event.key == "ctrl+j":
            event.prevent_default()
            event.stop()
            self.insert("\n")


class OneShotPromptScreen(ModalScreen[str | None]):
    """Asks for a prompt; dismisses with the prompt text, or None when cancelled."""

    DEFAULT_CSS = """
    OneShotPromptScreen {
        align: center middle;
    }

    OneShotPromptScreen #dialog {
        width: 1fr;
        height: auto;
        margin: 1;
        padding: 0 1;
        border: round $primary;
        background: $surface;
    }

    OneShotPromptScreen PromptTextArea {
        height: 10;
    }

    OneShotPromptScreen .hint {
        color: $text-muted;
    }
    """

    BINDINGS = [Binding("escape", "cancel", "Cancel")]

    def __init__(self, directory: Path) -> None:
        super().__init__()
        self.directory = directory

    def compose(self) -> ComposeResult:
        with Vertical(id="dialog"):
            yield Label(f"One-shot prompt for {self.directory.name or self.directory}")
            yield PromptTextArea()
            yield Label("Enter: run   Ctrl+J: new line   Esc: cancel", classes="hint")

    def on_mount(self) -> None:
        self.query_one(PromptTextArea).focus()

    def on_prompt_text_area_submitted(self, message: PromptTextArea.Submitted) -> None:
        prompt = self.query_one(PromptTextArea).text.strip()
        if prompt:
            self.dismiss(prompt)

    def action_cancel(self) -> None:
        self.dismiss(None)
