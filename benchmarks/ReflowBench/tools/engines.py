#!/usr/bin/env python3
"""Runs ReflowBench in several browser engines and prints one table that compares them.

    ./tools/engines.py --ladybird ~/src/ladybird/Build/release/bin/Ladybird.app/Contents/MacOS/Ladybird

Each engine runs headless with a scratch profile, one at a time. The results are also written as JSON,
one file per engine, to the directory --output names.
"""
import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

BENCHMARK_DIRECTORY = Path(__file__).resolve().parent.parent
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
FIREFOX = "/Applications/Firefox.app/Contents/MacOS/firefox"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BENCHMARK_DIRECTORY), **kwargs)

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        self.server.last_post = time.monotonic()
        if self.path == "/TestStarting":
            self.server.current_test = f"{body['suite']}/{body['test']}"
            if os.environ.get("REFLOWBENCH_TRACE"):
                print(f"{time.monotonic():.2f} {self.server.current_test}", file=sys.stderr)
        elif self.path == "/IterationComplete":
            self.server.iterations.append(body["results"]["detail"])
        elif self.path == "/BenchmarkComplete":
            self.server.done.set()
        self.send_response(200)
        self.end_headers()

    def log_message(self, format, *args):
        pass


def command_for(engine, executable, profile, url):
    if engine == "chrome":
        return [executable, "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
                "--window-size=2000,1000", f"--user-data-dir={profile}", url]
    if engine == "firefox":
        # Without this, performance.now() is rounded to a millisecond.
        Path(profile, "user.js").write_text(
            'user_pref("privacy.reduceTimerPrecision", false);\n'
            'user_pref("privacy.resistFingerprinting", false);\n'
            'user_pref("browser.shell.checkDefaultBrowser", false);\n')
        return [executable, "-headless", "-no-remote", "-profile", profile, "--width", "2000", "--height", "1000", url]
    if engine == "webkit":
        return [executable, url]
    return [executable, "--headless=manual", "--window-width", "2000", "--window-height", "1000", "--profile-path", profile, url]


def build_webkit_runner():
    source = Path(__file__).resolve().parent / "webkit-runner.swift"
    binary = Path(tempfile.gettempdir()) / "reflowbench-webkit-runner"
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        subprocess.run(["swiftc", "-O", "-o", str(binary), str(source)], check=True)
    return str(binary)


def run_engine(engine, executable, query, timeout):
    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.iterations = []
    server.current_test = None
    server.done = threading.Event()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    profile = tempfile.mkdtemp(prefix=f"reflowbench-{engine}-")
    url = f"http://127.0.0.1:{server.server_address[1]}/index.html?{query}"
    process = subprocess.Popen(command_for(engine, executable, profile, url), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        finished = server.done.wait(timeout)
    finally:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        server.shutdown()
        server.server_close()
        shutil.rmtree(profile, ignore_errors=True)
    if not finished:
        print(f"{engine}: did not finish within {timeout} s ({len(server.iterations)} iterations reported, last test started: {server.current_test})", file=sys.stderr)
    return server.iterations


def merge(iterations):
    """The median of each test over the iterations, keyed by category/id."""
    merged = {}
    for iteration in iterations:
        for result in iteration["results"]:
            entry = merged.setdefault(f"{result['category']}/{result['id']}", {"read": [], "flush": [], "error": None})
            if result["ok"]:
                entry["read"].append(result["readMicroseconds"])
                entry["flush"].append(result["flushMicroseconds"])
            else:
                entry["error"] = result.get("error")
    for entry in merged.values():
        for key in ("read", "flush"):
            values = sorted(entry[key])
            entry[key] = values[len(values) // 2] if values else None
    return merged


def format_time(value):
    if value is None:
        return "fail"
    if value >= 100:
        return f"{value:.0f}"
    if value >= 10:
        return f"{value:.1f}"
    return f"{value:.2f}"


def geometric_mean(values):
    values = [value for value in values if value]
    return math.exp(sum(math.log(value) for value in values) / len(values)) if values else float("nan")


def print_table(results, subject, loop):
    engines = list(results)
    others = [engine for engine in engines if engine != subject]
    names = sorted({name for merged in results.values() for name in merged})
    rows = []
    for name in names:
        times = {engine: results[engine].get(name, {}).get(loop) for engine in engines}
        best = min((times[engine] for engine in others if times[engine]), default=None)
        ratio = times.get(subject) / best if subject in times and times[subject] and best else None
        rows.append((name, times, ratio))
    if subject in engines and others:
        rows.sort(key=lambda row: -(row[2] or 0))
    width = max(len(name) for name in names)
    header = f"{'test':<{width}}" + "".join(f"{engine:>10}" for engine in engines)
    if subject in engines and others:
        header += f"{subject + '/best':>15}"
    print(f"\n{loop} loop, microseconds per round")
    print(header)
    for name, times, ratio in rows:
        line = f"{name:<{width}}" + "".join(f"{format_time(times[engine]):>10}" for engine in engines)
        if subject in engines and others:
            line += f"{(f'{ratio:.1f}x' if ratio else '-'):>15}"
        print(line)
    # The mean is over the tests that every engine passed, so the engines are compared on the same set.
    common = [name for name in names if all(results[engine].get(name, {}).get(loop) for engine in engines)]
    line = f"{'geometric mean':<{width}}" + "".join(
        f"{format_time(geometric_mean([results[engine][name][loop] for name in common])):>10}" for engine in engines)
    print(line + f"   ({len(common)} of {len(names)} tests)")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ladybird", help="Path to the Ladybird executable")
    parser.add_argument("--chrome", default=CHROME if os.path.exists(CHROME) else None)
    parser.add_argument("--firefox", default=FIREFOX if os.path.exists(FIREFOX) else None)
    parser.add_argument("--no-webkit", action="store_true", help="Leave out WebKit, which needs macOS and swiftc")
    parser.add_argument("--engines", help="Only these engines, separated by commas")
    parser.add_argument("--iterations", type=int, default=3)
    parser.add_argument("--query", default="", help="More query parameters for the page, such as tests=a,b or roundsScale=4")
    parser.add_argument("--timeout", type=int, default=120)
    parser.add_argument("--output", help="Directory for one JSON file per engine")
    parser.add_argument("--from-json", help="Print the tables from a directory --output wrote, without running anything")
    args = parser.parse_args()

    results = {}
    if args.from_json:
        for path in sorted(Path(args.from_json).glob("*.json")):
            results[path.stem] = merge(json.loads(path.read_text()))
    else:
        executables = {"chrome": args.chrome, "firefox": args.firefox, "ladybird": args.ladybird}
        if sys.platform == "darwin" and not args.no_webkit and shutil.which("swiftc"):
            executables["webkit"] = build_webkit_runner()
        wanted = args.engines.split(",") if args.engines else ["chrome", "firefox", "webkit", "ladybird"]
        query = f"iterationCount={args.iterations}" + (f"&{args.query}" if args.query else "")
        for engine in wanted:
            if not executables.get(engine):
                continue
            started = time.monotonic()
            iterations = run_engine(engine, executables[engine], query, args.timeout)
            if not iterations:
                continue
            failed = iterations[-1]["failed"]
            print(f"{engine}: {len(iterations)} iterations in {time.monotonic() - started:.1f} s, "
                  f"{iterations[-1]['wallMilliseconds'] / 1000:.1f} s each, {len(failed)} failed", file=sys.stderr)
            for failure in failed:
                print(f"  {failure['id']}: {failure['error']}", file=sys.stderr)
            results[engine] = merge(iterations)
            if args.output:
                Path(args.output).mkdir(parents=True, exist_ok=True)
                Path(args.output, f"{engine}.json").write_text(json.dumps(iterations, indent=1))
    if not results:
        sys.exit("no engine produced results")
    print_table(results, "ladybird", "read")
    print_table(results, "ladybird", "flush")


if __name__ == "__main__":
    main()
