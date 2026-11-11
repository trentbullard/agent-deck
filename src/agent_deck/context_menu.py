from textual.app import ComposeResult
from textual.binding import Binding
from textual.events import Click
from textual.geometry import Offset
from textual.screen import ModalScreen
from textual.widgets import OptionList
from textual.widgets.option_list import Option

from agent_deck.session_action import SessionAction

MENU_WIDTH = 24
MENU_BORDER_ROWS = 2


class DirectoryContextMenu(ModalScreen[SessionAction | None]):
    """A small menu drawn at the click position; dismisses with the chosen action or None."""

    DEFAULT_CSS = """
    DirectoryContextMenu {
        background: transparent;
    }

    DirectoryContextMenu OptionList {
        width: 24;
        height: auto;
        border: round $primary;
    }
    """

    BINDINGS = [Binding("escape", "dismiss_menu", "Close menu")]

    def __init__(self, anchor: Offset) -> None:
        super().__init__()
        self.anchor = anchor

    def compose(self) -> ComposeResult:
        yield OptionList(*(Option(action.value, id=action.name) for action in SessionAction))

    def on_mount(self) -> None:
        menu = self.query_one(OptionList)
        menu_height = len(SessionAction) + MENU_BORDER_ROWS
        left = min(self.anchor.x, max(0, self.size.width - MENU_WIDTH))
        top = min(self.anchor.y, max(0, self.size.height - menu_height))
        menu.styles.offset = (left, top)
        menu.focus()

    def on_option_list_option_selected(self, event: OptionList.OptionSelected) -> None:
        self.dismiss(SessionAction[event.option_id])

    def on_click(self, event: Click) -> None:
        clicked_widget, _ = self.get_widget_at(event.screen_x, event.screen_y)
        if clicked_widget is self:
            self.dismiss(None)

    def action_dismiss_menu(self) -> None:
        self.dismiss(None)
