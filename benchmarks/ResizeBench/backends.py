"""Browsers that can resize their own window on command.

Each one is driven by what it has built in, so nothing has to be installed beside the browser: Ladybird by its WebDriver
program, Chrome by the DevTools protocol over a pipe, and Firefox by Marionette, the protocol behind geckodriver.
"""
import fcntl
import http.client
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

COMMAND_TIMEOUT_SECONDS = 20
STARTUP_TIMEOUT_SECONDS = 20


class BrowserError(Exception):
    pass


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


class Browser:
    """A browser with one window. `process` is the root of its process tree."""

    def __init__(self, executable, show_window=False, arguments=()):
        self.executable = str(executable)
        self.show_window = show_window
        self.arguments = list(arguments)
        self.process = None
        # {height of the viewport: how much wider and taller than it the window is}
        self.chrome_sizes = {}
        self.profile = tempfile.TemporaryDirectory(prefix="resizebench-profile-", ignore_cleanup_errors=True)

    def __enter__(self):
        try:
            self.start()
        except BaseException:
            self.__exit__(None, None, None)
            raise
        return self

    def __exit__(self, *_):
        try:
            self.quit()
        except (OSError, BrowserError, http.client.HTTPException):
            pass
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait()
        self.profile.cleanup()

    def launch(self, command, **options):
        # A process group of its own, so that everything the browser started can be ended with it.
        self.process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                        start_new_session=True, **options)

    def call(self, name, *arguments):
        """Runs a command of harness.js and answers its result."""
        script = f"window.ResizeBench.command({json.dumps(name)}, {json.dumps(json.dumps(arguments))})"
        return json.loads(self.evaluate(script))

    def set_viewport(self, width, height):
        extra_width, extra_height = self.chrome_sizes.get(height, (0, 0))
        self.set_window_size(width + extra_width, height + extra_height)

    def measure_chrome(self, width, height):
        """Learns how much of the window is not page, so that every engine gets the same viewports. Firefox has a lower
        toolbar in a low window, so this is for one height."""
        for _ in range(4):
            self.set_viewport(width, height)
            deadline = time.monotonic() + 1
            previous = None
            # Until the size is right, or stays wrong.
            while (inner := self.call("size")) != [width, height] and (inner != previous or time.monotonic() < deadline - .8):
                previous = inner
                time.sleep(.05)
            if inner == [width, height]:
                self.chrome_sizes.setdefault(height, (0, 0))
                return
            extra_width, extra_height = self.chrome_sizes.get(height, (0, 0))
            self.chrome_sizes[height] = (extra_width + width - inner[0], extra_height + height - inner[1])
        raise BrowserError(f"asked for a viewport of {width}x{height}, got {inner[0]}x{inner[1]}")

    # What a browser has to answer:

    def start(self):
        raise NotImplementedError

    def quit(self):
        raise NotImplementedError

    def navigate(self, url):
        raise NotImplementedError

    def set_window_size(self, width, height):
        raise NotImplementedError

    def evaluate(self, expression):
        """Answers the string that the promise of a JavaScript expression resolves with."""
        raise NotImplementedError


class Ladybird(Browser):
    session = None

    @staticmethod
    def driver_beside(executable):
        directory = Path(executable).resolve().parent
        for name in ("ladybird-driver", "WebDriver"):
            if (directory / name).is_file():
                return directory / name
        raise BrowserError(f"there is no ladybird-driver beside {executable}")

    def request(self, method, path, body=None):
        # NB: A connection carries one request, as ladybird-driver does not answer a second one.
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=COMMAND_TIMEOUT_SECONDS)
        try:
            connection.request(method, path, None if body is None else json.dumps(body), {"Content-Type": "application/json"})
            response = connection.getresponse()
            value = json.loads(response.read())["value"]
        finally:
            connection.close()
        if response.status != 200:
            raise BrowserError(f"{method} {path}: {value.get('error')}: {value.get('message')}")
        return value

    def start(self):
        self.port = free_port()
        command = [str(self.driver_beside(self.executable)), "--listen-address", "127.0.0.1", "--port", str(self.port),
                   "--profile-path", self.profile.name]
        if not self.show_window:
            command.append("--headless")
        self.launch(command + self.arguments)
        deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
        while True:
            try:
                self.request("GET", "/status")
                break
            except OSError:
                if self.process.poll() is not None or time.monotonic() > deadline:
                    raise BrowserError("ladybird-driver did not start")
                time.sleep(0.05)
        capabilities = {} if self.show_window else {"ladybird:headless": True}
        self.session = self.request("POST", "/session", {"capabilities": {"alwaysMatch": capabilities}})["sessionId"]
        self.command("timeouts", {"script": COMMAND_TIMEOUT_SECONDS * 1000, "pageLoad": COMMAND_TIMEOUT_SECONDS * 1000})

    def command(self, name, body):
        return self.request("POST", f"/session/{self.session}/{name}", body)

    def quit(self):
        if self.session:
            self.request("DELETE", f"/session/{self.session}")

    def navigate(self, url):
        self.command("url", {"url": url})

    def set_window_size(self, width, height):
        self.command("window/rect", {"width": width, "height": height})

    def evaluate(self, expression):
        return self.command("execute/async", {"script": f"const done = arguments[0]; {expression}.then(done);", "args": []})


class Chrome(Browser):
    next_id = 0
    session = None

    def start(self):
        command = [self.executable, "--remote-debugging-pipe", f"--user-data-dir={self.profile.name}", "--no-first-run",
                   "--no-default-browser-check", "--disable-background-networking", "--disable-renderer-backgrounding",
                   "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"]
        if not self.show_window:
            command.append("--headless=new")
        # Chrome reads commands from descriptor 3 and writes answers to 4. Move the pipes out of the way of those first.
        to_browser_read, self.to_browser = os.pipe()
        self.from_browser, from_browser_write = os.pipe()
        ends = [fcntl.fcntl(end, fcntl.F_DUPFD_CLOEXEC, 100) for end in (to_browser_read, from_browser_write)]
        os.close(to_browser_read)
        os.close(from_browser_write)

        def connect_pipes():
            os.dup2(ends[0], 3)
            os.dup2(ends[1], 4)

        self.launch(command + self.arguments + ["about:blank"], preexec_fn=connect_pipes, pass_fds=(3, 4))
        for end in ends:
            os.close(end)
        self.pipe = os.fdopen(self.from_browser, "rb", buffering=0)
        self.pending = b""
        deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
        while True:
            pages = [target for target in self.request("Target.getTargets")["targetInfos"] if target["type"] == "page"]
            if pages:
                break
            if time.monotonic() > deadline:
                raise BrowserError("Chrome did not open a page")
            time.sleep(0.05)
        target = pages[0]["targetId"]
        self.window = self.request("Browser.getWindowForTarget", targetId=target)["windowId"]
        self.session = self.request("Target.attachToTarget", targetId=target, flatten=True)["sessionId"]

    def request(self, method, **parameters):
        self.next_id += 1
        message = {"id": self.next_id, "method": method, "params": parameters}
        if self.session and not method.startswith(("Browser.", "Target.")):
            message["sessionId"] = self.session
        os.write(self.to_browser, json.dumps(message).encode() + b"\0")
        while True:
            while b"\0" not in self.pending:
                data = self.pipe.read(1 << 16)
                if not data:
                    raise BrowserError("Chrome closed its pipe")
                self.pending += data
            text, _, self.pending = self.pending.partition(b"\0")
            answer = json.loads(text)
            if answer.get("id") == self.next_id:
                if "error" in answer:
                    raise BrowserError(f"{method}: {answer['error']['message']}")
                return answer["result"]

    def quit(self):
        self.request("Browser.close")
        self.process.wait(timeout=5)

    def navigate(self, url):
        self.request("Page.navigate", url=url)

    def set_window_size(self, width, height):
        self.request("Browser.setWindowBounds", windowId=self.window, bounds={"width": width, "height": height})

    def evaluate(self, expression):
        answer = self.request("Runtime.evaluate", expression=expression, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in answer:
            raise BrowserError(answer["exceptionDetails"].get("exception", {}).get("description", "script error"))
        return answer["result"]["value"]


class Firefox(Browser):
    next_id = 0
    connection = None

    def start(self):
        port = free_port()
        Path(self.profile.name, "user.js").write_text(
            f'user_pref("marionette.port", {port});\n'
            'user_pref("privacy.reduceTimerPrecision", false);\n'
            'user_pref("browser.shell.checkDefaultBrowser", false);\n'
            'user_pref("browser.aboutwelcome.enabled", false);\n'
            'user_pref("datareporting.policy.dataSubmissionEnabled", false);\n'
            'user_pref("app.update.disabledForTesting", true);\n')
        command = [self.executable, "-marionette", "-no-remote", "-profile", self.profile.name]
        if not self.show_window:
            command.append("-headless")
        self.launch(command + self.arguments)
        deadline = time.monotonic() + STARTUP_TIMEOUT_SECONDS
        while True:
            try:
                self.connection = socket.create_connection(("127.0.0.1", port), timeout=COMMAND_TIMEOUT_SECONDS)
                break
            except OSError:
                if self.process.poll() is not None or time.monotonic() > deadline:
                    raise BrowserError("Firefox did not start")
                time.sleep(0.05)
        self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.stream = self.connection.makefile("rb")
        self.receive()
        self.request("WebDriver:NewSession")
        self.request("WebDriver:SetTimeouts", script=COMMAND_TIMEOUT_SECONDS * 1000, pageLoad=COMMAND_TIMEOUT_SECONDS * 1000)

    def receive(self):
        length = b""
        while not length.endswith(b":"):
            byte = self.stream.read(1)
            if not byte:
                raise BrowserError("Firefox closed its connection")
            length += byte
        return json.loads(self.stream.read(int(length[:-1])))

    def request(self, method, **parameters):
        self.next_id += 1
        text = json.dumps([0, self.next_id, method, parameters]).encode()
        self.connection.sendall(b"%d:%s" % (len(text), text))
        _, _, error, result = self.receive()
        if error:
            raise BrowserError(f"{method}: {error['error']}: {error['message']}")
        return result

    def quit(self):
        if self.connection:
            self.request("Marionette:Quit", flags=["eForceQuit"])
            self.process.wait(timeout=5)

    def navigate(self, url):
        self.request("WebDriver:Navigate", url=url)

    def set_window_size(self, width, height):
        self.request("WebDriver:SetWindowRect", width=width, height=height)

    def evaluate(self, expression):
        return self.request("WebDriver:ExecuteAsyncScript",
                            script=f"const done = arguments[0]; {expression}.then(done);", args=[])["value"]


BROWSERS = {"ladybird": Ladybird, "chrome": Chrome, "firefox": Firefox}

DEFAULT_EXECUTABLES = {
    "darwin": {"chrome": "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
               "firefox": "/Applications/Firefox.app/Contents/MacOS/firefox"},
}.get(sys.platform, {"chrome": "/usr/bin/google-chrome", "firefox": "/usr/bin/firefox"})
