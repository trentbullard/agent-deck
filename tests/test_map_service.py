import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from agent_deck.map_service import (
    MapService,
    MapStatus,
    MapUnavailable,
    fetch_status_over_http,
)

OURS = b'{"service":"agent-deck-map","clients":2}'
NODE = "node.exe"


class FakeProcess:
    def __init__(self) -> None:
        self.exited = False
        self.terminated = 0
        self.killed = 0
        self.wait_timeouts: list[float | None] = []

    def poll(self) -> int | None:
        return 1 if self.exited else None

    def terminate(self) -> None:
        self.terminated += 1
        self.exited = True

    def kill(self) -> None:
        self.killed += 1
        self.exited = True

    def wait(self, timeout: float | None = None) -> int:
        self.wait_timeouts.append(timeout)
        return 0


class Harness:
    def __init__(
        self, directory: Path, replies: list[bytes | None], node: str | None = NODE
    ) -> None:
        self.replies = list(replies)
        self.last: bytes | None = None
        self.commands: list[list[str]] = []
        self.processes: list[FakeProcess] = []
        self.sleeps: list[float] = []
        self.now = 100.0
        self.start_exited = False
        self.service = MapService(
            map_directory=directory,
            fetch_status=self.fetch,
            start_process=self.start,  # type: ignore[arg-type]
            find_node=lambda: node,
            sleep=self.sleep,
            owner_pid=lambda: 4242,
            clock=lambda: self.now,
        )

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds

    def fetch(self, url: str) -> bytes | None:
        if self.replies:
            self.last = self.replies.pop(0)
        return self.last

    def start(self, command: list[str]) -> FakeProcess:
        self.commands.append(command)
        process = FakeProcess()
        process.exited = self.start_exited
        self.processes.append(process)
        return process


def build(directory: Path) -> Path:
    main_js = directory / "server" / "dist" / "server" / "src" / "main.js"
    index = directory / "web" / "dist" / "web" / "browser" / "index.html"
    for path in (main_js, index):
        path.parent.mkdir(parents=True)
        path.write_text("")
    return main_js


def test_status_is_none_when_nothing_answers(tmp_path: Path) -> None:
    assert Harness(tmp_path, [None]).service.status() is None


@pytest.mark.parametrize(
    "reply",
    [
        b"<html>",
        b'{"service":"other","clients":1}',
        b"[1]",
        b'{"service":"agent-deck-map","clients":"2"}',
        b'{"service":"agent-deck-map","clients":true}',
    ],
)
def test_status_is_none_when_another_program_answers(tmp_path: Path, reply: bytes) -> None:
    assert Harness(tmp_path, [reply]).service.status() is None


def test_status_parses_our_reply(tmp_path: Path) -> None:
    assert Harness(tmp_path, [OURS]).service.status() == MapStatus(clients=2)


def test_status_is_none_when_the_fetch_raises(tmp_path: Path) -> None:
    def broken(url: str) -> bytes | None:
        raise OSError("boom")

    assert MapService(map_directory=tmp_path, fetch_status=broken).status() is None


def test_the_status_call_sends_the_loopback_host_the_service_accepts() -> None:
    hosts: list[str | None] = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            hosts.append(self.headers.get("Host"))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(OURS)

        def log_message(self, format: str, *args: object) -> None:
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        port = server.server_address[1]
        assert fetch_status_over_http(f"http://127.0.0.1:{port}/") == OURS
    finally:
        server.shutdown()
        server.server_close()

    assert hosts == [f"127.0.0.1:{port}"]


def test_url_uses_loopback_and_port(tmp_path: Path) -> None:
    assert Harness(tmp_path, []).service.url == "http://127.0.0.1:47717/"


def test_ensure_running_reuses_a_service_that_is_already_answering(tmp_path: Path) -> None:
    harness = Harness(tmp_path, [OURS])

    assert harness.service.ensure_running() == MapStatus(clients=2)
    assert harness.commands == []


def test_ensure_running_reports_missing_node(tmp_path: Path) -> None:
    harness = Harness(tmp_path, [None], node=None)

    with pytest.raises(MapUnavailable, match="^Node.js was not found on PATH$"):
        harness.service.ensure_running()


def test_ensure_running_reports_an_unbuilt_map(tmp_path: Path) -> None:
    harness = Harness(tmp_path, [None])

    with pytest.raises(
        MapUnavailable,
        match=r"^The map is not built\. Run: cd map && npm install && npm run build$",
    ):
        harness.service.ensure_running()


def test_ensure_running_starts_node_and_waits_for_it(tmp_path: Path) -> None:
    main_js = build(tmp_path)
    harness = Harness(tmp_path, [None, None, None, OURS])

    assert harness.service.ensure_running() == MapStatus(clients=2)
    assert harness.commands == [[NODE, str(main_js), "--port", "47717", "--owner-pid", "4242"]]
    assert harness.sleeps == [0.1, 0.1]


def test_the_owner_pid_defaults_to_this_process(tmp_path: Path) -> None:
    main_js = build(tmp_path)
    commands: list[list[str]] = []

    def start(command: list[str]) -> FakeProcess:
        commands.append(command)
        return FakeProcess()

    replies: list[bytes | None] = [None, OURS]
    service = MapService(
        map_directory=tmp_path,
        fetch_status=lambda url: replies.pop(0),
        start_process=start,  # type: ignore[arg-type]
        find_node=lambda: NODE,
        sleep=lambda seconds: None,
    )
    service.ensure_running()

    assert commands == [[NODE, str(main_js), "--port", "47717", "--owner-pid", str(os.getpid())]]


def test_a_busy_port_is_reported(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None])

    with pytest.raises(
        MapUnavailable,
        match=r"^The map service did not start \(port 47717 may be in use\)$",
    ):
        harness.service.ensure_running()

    assert harness.processes[0].terminated == 1
    assert sum(harness.sleeps) == pytest.approx(5, abs=0.2)


def test_the_start_wait_ends_at_a_wall_clock_deadline(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None])
    fetches: list[float] = []

    def slow_fetch(url: str) -> bytes | None:
        fetches.append(harness.now)
        harness.now += 0.5
        return None

    harness.service.fetch_status = slow_fetch

    with pytest.raises(MapUnavailable, match="may be in use"):
        harness.service.ensure_running()

    # Summing only the 0.1 s sleeps would wait 25 s of fetch time longer (51 fetches).
    assert harness.now - fetches[0] < 5.0 + 1.5
    assert len(fetches) < 12
    assert harness.processes[0].terminated == 1


def test_an_early_exit_stops_the_wait(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None])
    harness.start_exited = True

    with pytest.raises(MapUnavailable, match="may be in use"):
        harness.service.ensure_running()

    assert harness.sleeps == []


def test_a_dead_service_is_started_again(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.ensure_running()
    harness.processes[0].exited = True
    harness.replies = [None, None, OURS]
    harness.last = None

    harness.service.ensure_running()

    assert len(harness.commands) == 2


def test_stop_terminates_what_this_instance_started(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.ensure_running()

    harness.service.stop()

    assert harness.processes[0].terminated == 1
    assert harness.processes[0].wait_timeouts == [3]


def test_stop_kills_a_process_that_ignores_terminate(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.ensure_running()
    process = harness.processes[0]
    process.terminate = lambda: None  # type: ignore[method-assign]

    def wait(timeout: float | None = None) -> int:
        if not process.killed:
            raise subprocess.TimeoutExpired("node", timeout or 0)
        return 0

    process.wait = wait  # type: ignore[method-assign]

    harness.service.stop()

    assert process.killed == 1


def test_stop_terminates_only_what_this_instance_started(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [OURS])
    harness.service.ensure_running()

    harness.service.stop()

    assert harness.processes == []


def test_stop_is_a_no_op_for_an_exited_process(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.ensure_running()
    harness.processes[0].exited = True

    harness.service.stop()

    assert harness.processes[0].terminated == 0


def test_ensure_running_after_stop_never_starts_a_process(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.stop()

    with pytest.raises(MapUnavailable, match="The deck is closing"):
        harness.service.ensure_running()

    assert harness.commands == []


def test_stop_still_terminates_a_process_started_before_it(tmp_path: Path) -> None:
    build(tmp_path)
    harness = Harness(tmp_path, [None, OURS])
    harness.service.ensure_running()

    harness.service.stop()

    assert harness.processes[0].terminated == 1
    with pytest.raises(MapUnavailable, match="The deck is closing"):
        harness.service.ensure_running()
    assert len(harness.commands) == 1
