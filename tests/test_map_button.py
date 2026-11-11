import asyncio
import threading
from pathlib import Path

import pytest
from textual.pilot import Pilot
from textual.widgets import Button

from agent_deck import app as app_module
from agent_deck.app import MAP_BUTTON_ID, REFRESH_BUTTON_ID, AgentDeckApp
from agent_deck.map_service import MapStatus, MapUnavailable

MAP_URL = "http://127.0.0.1:47717/"


class FakeMapService:
    def __init__(self, clients: int = 0, unavailable_reason: str | None = None) -> None:
        self.clients = clients
        self.unavailable_reason = unavailable_reason
        self.calls: list[str] = []
        self.url = MAP_URL

    def status(self) -> MapStatus | None:
        return MapStatus(clients=self.clients)

    def ensure_running(self) -> MapStatus:
        self.calls.append("ensure_running")
        if self.unavailable_reason is not None:
            raise MapUnavailable(self.unavailable_reason)
        return MapStatus(clients=self.clients)

    def stop(self) -> None:
        self.calls.append("stop")


class SlowMapService(FakeMapService):
    """ensure_running blocks while a gate is set up and not yet opened."""

    def __init__(self) -> None:
        super().__init__(clients=0)
        self.gate: threading.Event | None = None

    def ensure_running(self) -> MapStatus:
        if self.gate is not None:
            self.gate.wait(timeout=5)
        return super().ensure_running()


@pytest.fixture
def fast_poll(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(app_module, "MAP_POLL_SECONDS", 0.05)


def make_app(tmp_path: Path, service: FakeMapService | None, opened: list[str]) -> AgentDeckApp:
    return AgentDeckApp(tmp_path, map_service=service, open_browser=opened.append)  # type: ignore[arg-type]


async def settle(pilot: Pilot) -> None:
    # The directory tree's own loader worker is not ours to wait for.
    map_workers = [w for w in pilot.app.workers if w.group.startswith("map")]
    if map_workers:  # an empty list would mean "wait for every worker"
        await pilot.app.workers.wait_for_complete(map_workers)
    await pilot.pause()


def messages(pilot: Pilot) -> list[tuple[str, str]]:
    return [(n.message, n.severity) for n in pilot.app._notifications]


async def test_map_button_sits_after_refresh(tmp_path: Path):
    async with make_app(tmp_path, FakeMapService(), []).run_test() as pilot:
        ids = [child.id for child in pilot.app.query_one("#toolbar").children]
        assert ids == [REFRESH_BUTTON_ID, MAP_BUTTON_ID]


async def test_starting_the_deck_starts_the_service_but_opens_no_browser(tmp_path: Path):
    service, opened = FakeMapService(), []
    async with make_app(tmp_path, service, opened).run_test() as pilot:
        await settle(pilot)
        assert "ensure_running" in service.calls
        assert opened == []


async def test_clicking_map_opens_the_browser_when_no_board_is_open(tmp_path: Path):
    service, opened = FakeMapService(clients=0), []
    async with make_app(tmp_path, service, opened).run_test() as pilot:
        await settle(pilot)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await settle(pilot)
        assert opened == [MAP_URL]


async def test_clicking_map_when_a_board_is_open_notifies_instead(tmp_path: Path):
    service, opened = FakeMapService(clients=1), []
    async with make_app(tmp_path, service, opened).run_test() as pilot:
        await settle(pilot)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await settle(pilot)
        assert ("Map is already open in your browser", "information") in messages(pilot)
        assert opened == []


async def test_a_second_click_while_the_first_is_handled_is_ignored(tmp_path: Path):
    service, opened = SlowMapService(), []
    async with make_app(tmp_path, service, opened).run_test() as pilot:
        await settle(pilot)
        service.gate = threading.Event()
        button = pilot.app.query_one(f"#{MAP_BUTTON_ID}", Button)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        # Wait out the button's own press animation, which swallows clicks within it.
        await pilot.pause(button.active_effect_duration + 0.1)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await pilot.pause()
        service.gate.set()
        await settle(pilot)
        assert opened == [MAP_URL]

        await pilot.pause(button.active_effect_duration + 0.1)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await settle(pilot)
        assert opened == [MAP_URL, MAP_URL]


async def test_the_label_shows_a_dot_while_a_board_is_open(tmp_path: Path, fast_poll: None):
    service = FakeMapService(clients=1)
    async with make_app(tmp_path, service, []).run_test() as pilot:
        button = pilot.app.query_one(f"#{MAP_BUTTON_ID}", Button)
        await asyncio.sleep(0.4)
        assert str(button.label) == "● Map"
        service.clients = 0
        await asyncio.sleep(0.4)
        assert str(button.label) == "Map"


async def test_an_unavailable_map_is_reported_not_raised(tmp_path: Path):
    service = FakeMapService(unavailable_reason="Node.js was not found on PATH")
    opened: list[str] = []
    async with make_app(tmp_path, service, opened).run_test() as pilot:
        await settle(pilot)
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await settle(pilot)
        assert (
            "Map unavailable: Node.js was not found on PATH",
            "error",
        ) in messages(pilot)
        assert opened == []
        assert pilot.app.is_running


async def test_quitting_stops_the_service(tmp_path: Path):
    service = FakeMapService()
    async with make_app(tmp_path, service, []).run_test() as pilot:
        await settle(pilot)
        pilot.app.exit()
        await pilot.pause()
    assert "stop" in service.calls


async def test_no_map_service_means_a_notice(tmp_path: Path):
    async with AgentDeckApp(tmp_path).run_test() as pilot:
        await pilot.click(f"#{MAP_BUTTON_ID}")
        await pilot.pause()
        assert ("Map is not available in this session", "information") in messages(pilot)
