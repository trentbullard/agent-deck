import json
import os
import shutil
import subprocess
import threading
import time
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

DEFAULT_MAP_PORT = 47717
MAP_DIRECTORY = Path(__file__).resolve().parents[2] / "map"
SERVICE_NAME = "agent-deck-map"
SERVER_ENTRY = Path("server") / "dist" / "server" / "src" / "main.js"
WEB_ENTRY = Path("web") / "dist" / "web" / "browser" / "index.html"
STATUS_TIMEOUT_SECONDS = 0.5
START_WAIT_SECONDS = 5.0
POLL_INTERVAL_SECONDS = 0.1
STOP_WAIT_SECONDS = 3

FetchStatus = Callable[[str], bytes | None]
StartProcess = Callable[[list[str]], "subprocess.Popen[bytes]"]


@dataclass(frozen=True)
class MapStatus:
    clients: int


class MapUnavailable(Exception):
    """The map cannot be shown; str(error) is the reason to give the user."""


def fetch_status_over_http(url: str) -> bytes | None:
    """GET url + "api/status" directly (never through a proxy); None on any failure."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(url + "api/status", timeout=STATUS_TIMEOUT_SECONDS) as response:
            body: bytes = response.read()
            return body
    except Exception:
        return None


def start_without_console(command: list[str]) -> "subprocess.Popen[bytes]":
    """Start the service without a console window; the deck's console belongs to Textual."""
    return subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )


def parse_status(body: bytes | None) -> MapStatus | None:
    if body is None:
        return None
    try:
        data = json.loads(body)
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("service") != SERVICE_NAME:
        return None
    clients = data.get("clients")
    if isinstance(clients, bool) or not isinstance(clients, int):
        return None
    return MapStatus(clients=clients)


class MapService:
    """Finds, starts and stops the local map service. Safe to call from a background thread."""

    def __init__(
        self,
        port: int = DEFAULT_MAP_PORT,
        map_directory: Path = MAP_DIRECTORY,
        fetch_status: FetchStatus = fetch_status_over_http,
        start_process: StartProcess = start_without_console,
        find_node: Callable[[], str | None] = lambda: shutil.which("node"),
        sleep: Callable[[float], None] = time.sleep,
        owner_pid: Callable[[], int] = os.getpid,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.port = port
        self.map_directory = map_directory
        self.fetch_status = fetch_status
        self.start_process = start_process
        self.find_node = find_node
        self.sleep = sleep
        self.owner_pid = owner_pid
        self.clock = clock
        self.url = f"http://127.0.0.1:{port}/"
        self._process: subprocess.Popen[bytes] | None = None
        self._lock = threading.Lock()
        self._closed = False

    def status(self) -> MapStatus | None:
        try:
            return parse_status(self.fetch_status(self.url))
        except Exception:
            return None

    def ensure_running(self) -> MapStatus:
        with self._lock:
            if self._closed:
                raise MapUnavailable("The deck is closing")
            current = self.status()
            if current is not None:
                return current

            node = self.find_node()
            if node is None:
                raise MapUnavailable("Node.js was not found on PATH")
            main_js = self.map_directory / SERVER_ENTRY
            if not main_js.is_file() or not (self.map_directory / WEB_ENTRY).is_file():
                raise MapUnavailable(
                    "The map is not built. Run: cd map && npm install && npm run build"
                )

            # The service watches our pid and exits with us, even if the window is just closed.
            process = self.start_process(
                [node, str(main_js), "--port", str(self.port), "--owner-pid", str(self.owner_pid())]
            )
            self._process = process
            return self._wait_for(process)

    def _wait_for(self, process: "subprocess.Popen[bytes]") -> MapStatus:
        deadline = self.clock() + START_WAIT_SECONDS
        while True:
            current = self.status()
            if current is not None:
                return current
            if process.poll() is not None or self.clock() >= deadline:
                break
            self.sleep(POLL_INTERVAL_SECONDS)
        self._terminate(process)
        self._process = None
        raise MapUnavailable(f"The map service did not start (port {self.port} may be in use)")

    def stop(self) -> None:
        with self._lock:
            self._closed = True
            process, self._process = self._process, None
            if process is not None:
                self._terminate(process)

    @staticmethod
    def _terminate(process: "subprocess.Popen[bytes]") -> None:
        if process.poll() is not None:
            return
        process.terminate()
        try:
            process.wait(timeout=STOP_WAIT_SECONDS)
        except subprocess.TimeoutExpired:
            process.kill()
