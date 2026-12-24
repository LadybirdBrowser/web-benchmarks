#!/usr/bin/env python3
"""Runs ResizeBench: resizes a real browser window over realistic pages, and reports what each new size costs.

    ./resizebench.py --ladybird ~/src/ladybird/Build/release/bin/Ladybird.app/Contents/MacOS/ladybird

Give --ladybird more than once, as NAME=PATH, to compare builds. Add --chrome or --firefox to compare engines. The
browsers take turns, one at a time.
"""
import argparse
import ctypes
import json
import math
import os
import signal
import statistics
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DIRECTORY = Path(__file__).resolve().parent
sys.path.insert(0, str(DIRECTORY.parent.parent))

from backends import BROWSERS, DEFAULT_EXECUTABLES, BrowserError, Ladybird  # noqa: E402
from process_memory import process_tree, processes_of_this_platform  # noqa: E402

# The viewport, not the window: it is the same in every engine, and a window around it fits on the screen of a laptop.
WIDEST, NARROWEST = 1400, 520
TALLEST, SHORTEST = 720, 560

# The widths of a step each: across the usual breakpoints and back, never the same twice. The first one is not timed, for
# scripts and caches to warm up. Few steps keep a run of the whole suite near ten seconds.
WARM_UP_WIDTH = 1350
WIDTHS = (1150, 900, 620, 980, 1400)

DRAG_SECONDS = 0.4
DRAG_INTERVAL_SECONDS = 1 / 120

# A workload that takes longer than this in one browser is stuck, and the browser is killed.
WORKLOAD_TIMEOUT_SECONDS = 45

METRICS = {
    "width": "main thread milliseconds for one new width",
    "worst": "main thread milliseconds for the slowest new width",
    "height": "main thread milliseconds for one new height",
    "drag": "milliseconds between two sizes shown during a drag",
    "lag": "milliseconds from a size of the window during a drag to the page in that size",
    "cpu": "CPU milliseconds of all browser processes for one new width",
}


def load_workloads():
    return json.loads((DIRECTORY / "workloads.json").read_text())


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DIRECTORY), **kwargs)

    def end_headers(self):
        # An isolated page gets timers of 5 to 20 microseconds. Others get up to a millisecond.
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def start_server(port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class CPUMeter:
    """The CPU seconds that a tree of processes has used so far."""

    def __init__(self, root):
        self.root = root
        self.processes = processes_of_this_platform()
        # Listing every process of the machine takes ps 50 milliseconds. Asking for children takes microseconds.
        if sys.platform == "darwin":
            timebase = (ctypes.c_uint32 * 2)()
            ctypes.CDLL(None).mach_timebase_info(timebase)
            self.seconds_per_tick = timebase[0] / timebase[1] / 1e9

    def tree(self):
        if sys.platform != "darwin":
            return process_tree(self.processes.list(), self.root)
        tree = [self.root]
        children = (ctypes.c_int * 1024)()
        for pid in tree:
            tree += children[:self.processes.libproc.proc_listchildpids(pid, children, ctypes.sizeof(children))]
        return tree

    def read(self):
        """{pid: CPU seconds}"""
        used = {}
        for pid in self.tree():
            if sys.platform == "darwin":
                from process_memory import RUsageInfoV4
                info = RUsageInfoV4()
                if self.processes.libproc.proc_pid_rusage(pid, self.processes.RUSAGE_INFO_V4, ctypes.byref(info)) == 0:
                    used[pid] = (info.ri_user_time + info.ri_system_time) * self.seconds_per_tick
            elif sys.platform == "linux":
                try:
                    fields = Path(f"/proc/{pid}/stat").read_text(errors="replace").rpartition(")")[2].split()
                except OSError:
                    continue
                used[pid] = (int(fields[11]) + int(fields[12])) / os.sysconf("SC_CLK_TCK")
        return used

    @staticmethod
    def difference(before, after):
        # A process that started in between has used everything it used in between.
        return sum(after[pid] - before.get(pid, 0) for pid in after)


def run_steps(browser, sizes):
    records = []
    for width, height in sizes:
        browser.set_viewport(width, height)
        record = browser.call("step", width, height)
        if record is None:
            raise BrowserError(f"the page never showed the size {width}x{height}; it has {browser.call('size')}")
        records.append(record)
    return records


def run_drag(browser):
    """Moves the edge of the window as a hand does: where it is depends on the time, not on what the browser manages."""
    begin = browser.call("beginDrag")
    sent = []
    start = time.monotonic()
    # Both clocks are the system's, but a page's can have been set at its start and drifted since. Ask it.
    offset = begin - time.time() * 1000
    while (elapsed := time.monotonic() - start) < DRAG_SECONDS:
        # Out and back, slower at both ends.
        position = (1 - math.cos(2 * math.pi * elapsed / DRAG_SECONDS)) / 2
        width = round(WIDEST - (WIDEST - NARROWEST) * position)
        if not sent or sent[-1][0] != width:
            sent.append((width, time.time() * 1000 + offset))
            browser.set_viewport(width, TALLEST)
        time.sleep(max(0, DRAG_INTERVAL_SECONDS - (time.monotonic() - start - elapsed)))
    records = browser.call("endDrag")
    # Every page starts at the size that the steps end with.
    browser.set_viewport(WIDEST, SHORTEST)
    if not records:
        raise BrowserError("the page got no resize event during the drag")
    lags = []
    for record in records:
        times = [at for width, at in sent if width == record["width"] and at <= record["at"]]
        if times:
            lags.append(record["at"] - times[-1])
    gaps = [later["at"] - earlier["at"] for earlier, later in zip(records, records[1:])]
    return {
        # Until the last size was shown, as a slow page shows too few to count them in a fixed time.
        "drag": (records[-1]["at"] - begin) / len(records),
        "lag": statistics.mean(lags) if lags else None,
        "longest_gap": max(gaps, default=DRAG_SECONDS * 1000),
        "frames": len(records),
        "sent": len(sent),
    }


def run_workload(browser, workload, base_url, options):
    browser.navigate(f"{base_url}/workloads/{workload['page']}.html")
    deadline = time.monotonic() + 15
    while True:
        # Chrome answers the navigation before the page is there.
        try:
            page = browser.call("ready", workload.get("scroll", 0))
            break
        except (BrowserError, TypeError, KeyError):
            if time.monotonic() > deadline:
                raise
            time.sleep(0.05)
    if page["visible"] != "visible":
        raise BrowserError("the page is hidden, so it does not render")

    if not browser.chrome_sizes:
        for height in (SHORTEST, TALLEST):
            browser.measure_chrome(WIDEST, height)
    run_steps(browser, [(WARM_UP_WIDTH, TALLEST)])

    widths = [(width, TALLEST) for width in WIDTHS] * options.repeat
    heights = [(WIDEST, SHORTEST)]
    meter = CPUMeter(browser.process.pid)
    before = meter.read()
    width_records = run_steps(browser, widths)
    cpu_seconds = meter.difference(before, meter.read())
    height_records = run_steps(browser, heights)

    width_times = [record["milliseconds"] for record in width_records]
    height_times = [record["milliseconds"] for record in height_records]
    result = {
        "elements": page["elements"],
        "contentHeight": page["contentHeight"],
        "devicePixelRatio": page["devicePixelRatio"],
        "userAgent": page["userAgent"],
        "width_steps": [[record["width"], round(record["milliseconds"], 3)] for record in width_records],
        "height_steps": [[record["height"], round(record["milliseconds"], 3)] for record in height_records],
        "width_total": sum(width_times),
        "height_total": sum(height_times),
        "width": statistics.mean(width_times),
        "worst": max(width_times),
        "height": statistics.mean(height_times),
        "cpu": cpu_seconds * 1000 / len(widths) or None,
    }
    if options.drag:
        result.update(run_drag(browser))
    if options.check:
        browser.set_viewport(873, TALLEST)
        result.update(browser.call("check") or {})
    return result


def run_browser(kind, executable, workloads, options, report=lambda *_: None, before_quit=None):
    """{workload id: result} for one launch of one browser."""
    server = start_server()
    base_url = f"http://127.0.0.1:{server.server_address[1]}"
    results = {}
    remaining = list(workloads)
    try:
        while remaining:
            # A workload that takes the browser down fails alone: the next one gets a new browser.
            with BROWSERS[kind](executable, options.show_window, options.browser_argument) as browser:
                while remaining:
                    workload = remaining.pop(0)
                    process_group = browser.process.pid
                    watchdog = threading.Timer(WORKLOAD_TIMEOUT_SECONDS * options.repeat, os.killpg, (process_group, signal.SIGKILL))
                    watchdog.start()
                    started = time.monotonic()
                    try:
                        result = run_workload(browser, workload, base_url, options)
                    except (BrowserError, OSError, ValueError) as error:
                        result = {"error": f"{type(error).__name__}: {error}"}
                    finally:
                        watchdog.cancel()
                    result["seconds"] = round(time.monotonic() - started, 2)
                    results[workload["id"]] = result
                    report(workload["id"], result)
                    if "width" not in result:
                        break
                if not remaining and before_quit:
                    before_quit(browser)
    finally:
        server.shutdown()
        server.server_close()
    return results


def geometric_mean(values):
    return math.exp(statistics.mean(math.log(max(value, 1e-3)) for value in values)) if values else float("nan")


def runner_results(results):
    """The results of one iteration as run.py takes them. A test has the time of all its steps."""
    suites = {}
    for name, result in results.items():
        if "error" in result:
            continue
        tests = {"width": {"total": result["width_total"]}, "height": {"total": result["height_total"]}}
        suites[name] = {"total": result["width_total"] + result["height_total"], "tests": tests}
    passed = [result for result in results.values() if "error" not in result]
    return {
        "total": sum(suite["total"] for suite in suites.values()),
        # Bigger is better: how many new widths in a second the main thread could keep up with.
        "score": 1000 / geometric_mean([result["width"] for result in passed]) if passed else 0,
        "tests": suites,
    }


def run_for_runner(executable, iterations, show_window, browser_arguments, add_iteration, before_quit):
    """Runs Ladybird for run.py. Answers whether every workload passed. `add_iteration` gets the results of each
    iteration, and `before_quit` the browser's root process while everything is still running."""
    options = argparse.Namespace(show_window=show_window, browser_argument=browser_arguments, drag=False, check=False, repeat=1)
    workloads = load_workloads()
    ok = True

    def report(name, result):
        nonlocal ok
        if "error" in result:
            ok = False
            print(f"Failed 'ResizeBench/{name}': {result['error']}", file=sys.stderr)
        else:
            print(f"Completed 'ResizeBench/{name}'")

    for iteration in range(iterations):
        results = run_browser("ladybird", executable, workloads, options, report, lambda browser: before_quit(browser.process.pid))
        if ok:
            add_iteration(runner_results(results))
    return ok


# --- Tables ---

def median_over(iterations, name, metric):
    values = [iteration[name][metric] for iteration in iterations
              if name in iteration and "error" not in iteration[name] and iteration[name].get(metric) is not None]
    return statistics.median(values) if values else None


def format_value(value):
    if value is None:
        return "-"
    return f"{value:.0f}" if value >= 100 else f"{value:.1f}" if value >= 10 else f"{value:.2f}"


def print_summary(results, workloads):
    metrics = [metric for metric in METRICS
               if any(median_over(iterations, workload["id"], metric) is not None
                      for iterations in results.values() for workload in workloads)]
    width = max(len(workload["id"]) for workload in workloads)
    for label, iterations in results.items():
        print(f"\n{label}, median of {len(iterations)}")
        print(f"{'workload':<{width}}" + "".join(f"{metric[:9]:>10}" for metric in metrics))
        for workload in workloads:
            values = [median_over(iterations, workload["id"], metric) for metric in metrics]
            print(f"{workload['id']:<{width}}" + "".join(f"{format_value(value):>10}" for value in values))
        means = [geometric_mean([value for workload in workloads
                                 if (value := median_over(iterations, workload["id"], metric)) is not None]) for metric in metrics]
        print(f"{'geometric mean':<{width}}" + "".join(f"{format_value(value):>10}" for value in means))
    print()
    for metric in metrics:
        print(f"  {metric:<13}{METRICS[metric]}")


def print_comparison(results, workloads, metric):
    labels = list(results)
    rows = []
    for workload in workloads:
        values = [median_over(results[label], workload["id"], metric) for label in labels]
        others = [value for value in values[1:] if value]
        rows.append((workload["id"], values, values[0] / min(others) if values[0] and others else None))
    if not any(ratio for _, _, ratio in rows):
        return
    # Not every workload has every number.
    rows = [row for row in rows if any(row[1])]
    rows.sort(key=lambda row: -(row[2] or math.inf))
    width = max(len(name) for name, _, _ in rows)
    columns = [max(10, len(label) + 2) for label in labels]
    ratio_title = f"{labels[0]}/{'best' if len(labels) > 2 else labels[1]}"
    print(f"\n{metric}: {METRICS[metric]}")
    print(f"{'workload':<{width}}" + "".join(f"{label:>{column}}" for label, column in zip(labels, columns)) + f"  {ratio_title}")
    for name, values, ratio in rows:
        print(f"{name:<{width}}" + "".join(f"{format_value(value):>{column}}" for value, column in zip(values, columns)) +
              f"  {f'{ratio:.2f}x' if ratio else '-'}")
    # Only the workloads that every column has, so the columns are compared on the same set.
    common = [values for _, values, _ in rows if all(values)]
    if common:
        means = [geometric_mean([values[i] for values in common]) for i in range(len(labels))]
        print(f"{'geometric mean':<{width}}" + "".join(f"{format_value(value):>{column}}" for value, column in zip(means, columns)) +
              f"  {means[0] / min(means[1:]):.2f}x   ({len(common)} of {len(rows)})")


def main():
    # Ending the tool has to end its browsers too, so let the exception that closes them happen.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ladybird", action="append", default=[], metavar="[NAME=]PATH", help="A Ladybird executable; its WebDriver program has to be beside it")
    for kind in ("chrome", "firefox"):
        parser.add_argument(f"--{kind}", nargs="?", const=DEFAULT_EXECUTABLES[kind], metavar="PATH", help=f"Also run {kind.capitalize()}")
    parser.add_argument("--tests", default="", help="Only these workloads, separated by commas")
    parser.add_argument("--shard", metavar="I/N", help="Only the I-th of N parts of the workloads, as in 1/2. Parts that run at the same time disturb each other's times, so that is for checks alone")
    parser.add_argument("--iterations", type=int, default=1)
    parser.add_argument("--repeat", type=int, default=1, help="Repeat the width steps, to have something to attach a profiler to")
    parser.add_argument("--drag", action="store_true", help="Also drag the edge of the window over each page")
    parser.add_argument("--check", action="store_true", help="Also check each layout after resizing against one from nothing")
    parser.add_argument("--show-window", action="store_true", help="Resize a window on the screen instead of a headless one")
    parser.add_argument("--browser-argument", action="append", default=[], metavar="ARGUMENT")
    parser.add_argument("--output", metavar="DIR", help="Write one JSON file per browser")
    parser.add_argument("--from-json", metavar="DIR", help="Print the tables of an earlier --output, without running anything")
    parser.add_argument("--list", action="store_true", help="List the workloads")
    parser.add_argument("--serve", type=int, metavar="PORT", help="Only serve the pages, to resize them by hand")
    options = parser.parse_args()

    workloads = load_workloads()
    if options.tests:
        wanted = options.tests.split(",")
        if unknown := set(wanted) - {workload["id"] for workload in workloads}:
            parser.error(f"no such workload: {', '.join(sorted(unknown))}")
        workloads = [workload for workload in workloads if workload["id"] in wanted]
    if options.shard:
        index, _, count = options.shard.partition("/")
        workloads = workloads[int(index) - 1::int(count)]
    if options.list:
        for workload in workloads:
            print(f"{workload['id']:<30}{workload['blurb']}")
        return
    if options.serve is not None:
        server = start_server(options.serve)
        print(f"http://127.0.0.1:{server.server_address[1]}/")
        try:
            threading.Event().wait()
        except KeyboardInterrupt:
            return

    failed = False
    if options.from_json:
        results = {path.stem: json.loads(path.read_text()) for path in sorted(Path(options.from_json).glob("*.json"),
                                                                             key=lambda path: (path.stem in ("chrome", "firefox"), path.stem))}
        if not results:
            parser.error(f"no results in {options.from_json}")
    else:
        browsers = []
        for value in options.ladybird:
            label, separator, path = value.partition("=")
            browsers.append((label, "ladybird", path) if separator else (f"ladybird{len(browsers) + 1 if browsers else ''}", "ladybird", value))
        browsers += [(kind, kind, path) for kind in ("chrome", "firefox") if (path := getattr(options, kind))]
        if not browsers:
            parser.error("name at least one browser")
        for label, kind, path in browsers:
            if not Path(path).is_file():
                parser.error(f"{path} is not there")
            if kind == "ladybird":
                Ladybird.driver_beside(path)
        results = {label: [] for label, _, _ in browsers}
        for iteration in range(options.iterations):
            # Every other round goes the other way, so that no browser always runs first.
            for label, kind, path in browsers if iteration % 2 == 0 else reversed(browsers):
                started = time.monotonic()
                results[label].append({})
                clear = "\r\033[K" if sys.stderr.isatty() else ""

                def report(name, result):
                    # Written after every workload, so that a run that is stopped keeps what it has.
                    results[label][-1][name] = result
                    if options.output:
                        Path(options.output).mkdir(parents=True, exist_ok=True)
                        Path(options.output, f"{label}.json").write_text(json.dumps(results[label], indent=1))
                    if "error" in result:
                        print(f"{clear}{label}: {name} failed: {result['error']}", file=sys.stderr, flush=True)
                    elif clear:
                        print(f"{clear}{label}: {name}", end="", file=sys.stderr, flush=True)

                run_browser(kind, path, workloads, options, report)
                failures = sum("error" in result for result in results[label][-1].values())
                failed |= failures > 0
                print(f"{clear}{label}: {time.monotonic() - started:.0f} s, {failures} failed", file=sys.stderr)

    if len(results) == 1:
        print_summary(results, workloads)
    else:
        for metric in METRICS:
            print_comparison(results, workloads, metric)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
