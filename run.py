#!/usr/bin/env python3
import argparse
import json
import os
import signal
import socket
import statistics
import subprocess
import sys
import tempfile
import threading
import time
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlencode, urlunparse

from tabulate import tabulate

from process_memory import MemoryUnavailable, measure_memory

# How long the browser gets to launch, load the page, and start running the first test.
STARTUP_TIMEOUT_SECONDS = 10

# How long the browser gets to exit after being asked to quit at the end of a benchmark.
SHUTDOWN_GRACE_PERIOD_SECONDS = 10

test_results = {}
benchmark_totals = {}

# {benchmark: {metric: [{process name: bytes} for every launch]}}
benchmark_memory = {}

# What benchmark_memory's metrics are called in the tables. Only macOS reports the peak.
MEMORY_METRICS = {"end_memory": "Memory at end (MB)", "peak_memory": "Peak memory (MB)"}


def append_table_data(benchmark, results):
    def append_tests_recursively(benchmark, json_object, suite=None, test=None):
        if isinstance(json_object, dict):
            if "total" in json_object and isinstance(json_object["total"], (int, float)):
                if suite is not None and test is not None:
                    if benchmark not in test_results:
                        test_results[benchmark] = {}
                    if suite not in test_results[benchmark]:
                        test_results[benchmark][suite] = {}
                    if test not in test_results[benchmark][suite]:
                        test_results[benchmark][suite][test] = []
                    test_results[benchmark][suite][test].append(json_object["total"] / 1000)

            if "tests" in json_object and isinstance(json_object["tests"], dict):
                for key, value in json_object["tests"].items():
                    if suite is not None:
                        append_tests_recursively(benchmark, value, suite, key)
                    else:
                        append_tests_recursively(benchmark, value, key)

    append_tests_recursively(benchmark, results)

    if benchmark not in benchmark_totals:
        benchmark_totals[benchmark] = {}

    if "totalTime" not in benchmark_totals[benchmark]:
        benchmark_totals[benchmark]["totalTime"] = []
    benchmark_totals[benchmark]["totalTime"].append(results["total"] / 1000)

    if "score" in results:
        if "reported_score" not in benchmark_totals[benchmark]:
            benchmark_totals[benchmark]["reported_score"] = []
        benchmark_totals[benchmark]["reported_score"].append(results["score"])


def summarize(runs):
    return {
        "mean": statistics.mean(runs),
        "stdev": statistics.stdev(runs) if len(runs) > 1 else 0.0,
        "min": min(runs),
        "max": max(runs),
        "runs": runs,
    }


def summarize_memory(launches, processes):
    """The total over all processes, and each process under "processes". One that wasn't running used no memory, so it
    counts as 0: every process has a value for every launch, and they add up to the total."""
    summary = summarize([sum(launch.values()) for launch in launches])
    summary["processes"] = {process: summarize([launch.get(process, 0) for launch in launches]) for process in processes}
    return summary


def format_megabytes(summary):
    mean = f"{summary['mean'] / 1e6:.1f}"
    return f"{mean} ± {summary['stdev'] / 1e6:.1f}" if len(summary["runs"]) > 1 else mean


class BenchmarkHTTPRequestHandler(SimpleHTTPRequestHandler):
    # On Windows, Python takes types from the registry, which can have a wrong one for scripts. Browsers only run a
    # module that is served as JavaScript.
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".mjs": "text/javascript",
    }

    def do_POST(self):
        self.server.last_progress_time = time.monotonic()
        if self.path == "/TestStarting":
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            json_data = json.loads(post_data.decode('utf-8'))
            self.server.current_test = "/".join(filter(None, (json_data["benchmark"], json_data["suite"], json_data["test"])))
            self.server.phase = "running"
            print(f"Started '{self.server.current_test}'")
            self.send_response(200)
            self.end_headers()

        elif self.path == "/TestComplete":
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            json_data = json.loads(post_data.decode('utf-8'))
            test_name = "/".join(filter(None, (json_data["benchmark"], json_data["suite"], json_data["test"])))
            print(f"Completed '{test_name}'")
            self.send_response(200)
            self.end_headers()

        elif self.path == "/IterationComplete":
            content_length = int(self.headers['Content-Length'])
            post_data = self.rfile.read(content_length)
            json_data = json.loads(post_data.decode('utf-8'))
            append_table_data(json_data["benchmark"], json_data["results"])
            self.send_response(200)
            self.end_headers()

        elif self.path == "/Heartbeat":
            # Sent by suites whose individual tests can legitimately run longer than the
            # stall timeout; receiving any POST already refreshed last_progress_time.
            self.send_response(200)
            self.end_headers()

        elif self.path == "/BenchmarkComplete":
            content_length = int(self.headers['Content-Length'])
            json_data = json.loads(self.rfile.read(content_length).decode('utf-8'))
            # Every test has been timed by now, so measuring can't disturb any.
            try:
                memory = measure_memory(self.server.running_ladybird_process.pid)
                for metric, processes in memory.items():
                    benchmark_memory.setdefault(json_data["benchmark"], {}).setdefault(metric, []).append(processes)
            except MemoryUnavailable as error:
                print(f"Error: Can't measure the browser's memory: {error}", file=sys.stderr)
                self.server.memory_unavailable = True
            # Measuring the memory is not part of the time the browser gets to exit.
            self.server.last_progress_time = time.monotonic()
            self.server.phase = "finished"
            def run_callback():
                if self.server.running_ladybird_process:
                    ask_browser_to_quit(self.server.running_ladybird_process)

            self.send_response(200)
            self.end_headers()
            threading.Thread(target=run_callback, daemon=True).start()
            return
        else:
            self.send_error(404, "No such POST endpoint")


    def log_message(self, format, *args):
        pass


class BenchmarkHTTPServer(HTTPServer):
    request_queue_size = 128


def start_http_server():
    server = BenchmarkHTTPServer(('localhost', 0), BenchmarkHTTPRequestHandler)
    server.running_ladybird_process = None
    server.memory_unavailable = False
    server.last_progress_time = time.monotonic()
    server.current_test = None
    server.phase = "startup"
    server.server_thread = threading.Thread(target=server.serve_forever, daemon=True)
    server.server_thread.start()
    for _ in range(50):
        try:
            with socket.create_connection(server.server_address, timeout=0.1):
                break
        except OSError:
            time.sleep(0.1)
    else:
        print("Error: HTTP server did not start within timeout")
        server.shutdown()
        sys.exit(1)
    return server


def profile_directory_for(browser):
    # Snap-confined Chromium cannot read /tmp or hidden directories in $HOME, so its
    # profile has to live inside the snap's own writable area.
    if browser == "chromium":
        snap_common = Path.home() / "snap" / "chromium" / "common"
        if snap_common.is_dir():
            return tempfile.TemporaryDirectory(prefix="benchmark-profile-", dir=snap_common)
    return tempfile.TemporaryDirectory(prefix="ladybird-benchmark-profile-")


def launch_options_for(browser):
    """What subprocess.Popen needs for the browser to be able to hear ask_browser_to_quit()."""
    if sys.platform != "win32":
        return {}
    # Windows only delivers Ctrl+Break to a process group of its own, and Ladybird only hears it in the console of its
    # parent, which it attaches to when asked.
    options = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    if browser == "ladybird":
        options["env"] = dict(os.environ, LADYBIRD_ATTACH_CONSOLE="1")
    return options


def ask_browser_to_quit(process):
    # Windows has no signal to send; Ctrl+Break is what a console process is stopped with there.
    try:
        process.send_signal(signal.CTRL_BREAK_EVENT if sys.platform == "win32" else signal.SIGINT)
    except OSError as error:
        print(f"Warning: Can't ask the browser to quit: {error}", file=sys.stderr)


def run_benchmark(benchmark_path, runner_url, benchmark_params, ladybird_arguments, timeout, verbose=False, browser="ladybird"):
    current_dir = os.getcwd()
    os.chdir(benchmark_path)
    server = start_http_server()
    profile = profile_directory_for(browser)

    query = urlencode(benchmark_params)
    _, port = server.server_address
    url = urlunparse(("http", f"localhost:{port}", runner_url, "", query, ""))

    if browser == "chromium":
        ladybird_cmd = ladybird_arguments + [f"--user-data-dir={profile.name}", url]
    else:
        ladybird_cmd = ladybird_arguments + ["--profile-path", profile.name, url]

    try:
        launch_options = launch_options_for(browser)
        if not verbose:
            launch_options["stdout"] = subprocess.DEVNULL
        process = subprocess.Popen(ladybird_cmd, **launch_options)
        server.running_ladybird_process = process

        while True:
            try:
                process.wait(timeout=0.5)
                if server.phase != "finished":
                    print(f"Error: Benchmark process exited with status {process.returncode} before completing.", file=sys.stderr)
                    return False
                return not server.memory_unavailable
            except subprocess.TimeoutExpired:
                phase = server.phase
                stalled_time = time.monotonic() - server.last_progress_time
                if phase == "startup":
                    if stalled_time > STARTUP_TIMEOUT_SECONDS:
                        print(f"Error: Benchmark did not start running tests within {STARTUP_TIMEOUT_SECONDS} seconds.", file=sys.stderr)
                        break
                elif phase == "running":
                    if timeout and stalled_time > timeout:
                        print(f"Error: Test '{server.current_test}' did not complete within {timeout:g} seconds.", file=sys.stderr)
                        break
                elif phase == "finished":
                    if stalled_time > SHUTDOWN_GRACE_PERIOD_SECONDS:
                        print(f"Warning: The browser did not exit within {SHUTDOWN_GRACE_PERIOD_SECONDS} seconds of being asked to quit, and was killed.", file=sys.stderr)
                        process.kill()
                        process.wait()
                        return not server.memory_unavailable

        process.kill()
        process.wait()
        return False

    except KeyboardInterrupt:
        print("\nInterrupted by user.")
        process.kill()
        process.wait()
        sys.exit(1)
    finally:
        server.shutdown()
        server.server_close()
        server.server_thread.join(timeout=2)
        profile.cleanup()
        os.chdir(current_dir)


def run_resize_bench(benchmark_path, args):
    """ResizeBench resizes the browser's window, which a page cannot do, so it drives the browser itself."""
    if args.browser != "ladybird":
        print("Error: Run ResizeBench in other browsers with benchmarks/ResizeBench/resizebench.py.", file=sys.stderr)
        return False
    sys.path.insert(0, str(benchmark_path))
    import resizebench

    def add_memory(pid):
        for metric, processes in measure_memory(pid).items():
            benchmark_memory.setdefault("ResizeBench", {}).setdefault(metric, []).append(processes)

    try:
        return resizebench.run_for_runner(args.executable, args.iterations or 1, args.show_window, args.browser_argument,
                                          lambda results: append_table_data("ResizeBench", results), add_memory)
    except (resizebench.BrowserError, MemoryUnavailable) as error:
        print(f"Error: {error}", file=sys.stderr)
        return False


def main():
    # The results tables contain characters that the code page of output redirected on Windows cannot encode.
    sys.stdout.reconfigure(encoding="utf-8")

    # A benchmark with "default": False runs only when --benchmarks names it.
    available_benchmarks = {
        "JetStream3": { "runner_url": "index.html", "timeout": 300, "default": False },
        "MicroWeb": { "runner_url": "index.html", "timeout": 30, "split_by_directory": True },
        "ReflowBench": { "runner_url": "index.html", "timeout": 30 },
        "ResizeBench": { "runner": run_resize_bench },
        "Speedometer2": { "runner_url": "index.html" },
        "Speedometer3": { "runner_url": "index.html" },
        "StyleBench": { "runner_url": "index.html" },
        "StyleBenchConservative": { "runner_url": "StyleBenchConservative/index.html", "server_root": "." },
        "WebKitBindings": { "runner_url": "index.html", "timeout": 30 },
        "WebKitCSS": { "runner_url": "index.html", "timeout": 30 },
        "WebKitDOM": { "runner_url": "index.html", "timeout": 30 },
        "WebKitParser": { "runner_url": "index.html", "timeout": 30 },
        "WebKitSVG": { "runner_url": "index.html", "timeout": 30 },
    }

    parser = argparse.ArgumentParser(description="Speedometer benchmark runner")
    parser.add_argument("--executable", type=str, help="Path to Ladybird executable", required=True)
    parser.add_argument("--benchmarks", type=str, help="Benchmarks to run (comma-separated); \"all\" runs the default ones", default="all")
    parser.add_argument("--iterations", type=int, help="Number of iterations to run")
    parser.add_argument("--show-window", action="store_true", help="Show the browser window during the test run")
    parser.add_argument("--output", "-o", default="results.json", help="JSON output file name.")
    parser.add_argument("--timeout", type=float, help="Per-test timeout in seconds; the browser is killed if no test completes within this time (0 to disable)")
    parser.add_argument("--verbose", "-v", action="store_true", help="Show browser stdout in addition to stderr")
    parser.add_argument("--browser", choices=["ladybird", "chromium"], default="ladybird", help="Which browser the executable is; chromium gets Chromium-appropriate arguments")
    parser.add_argument("--jitless", action="store_true", help="Chromium only: disable the V8 JIT for a fairer engine comparison")
    parser.add_argument("--browser-argument", action="append", default=[], metavar="ARGUMENT", help="An extra argument for the browser, as in --browser-argument=--disable-sandbox; may be given more than once")
    parser.add_argument("--split-suites", action="store_true", help="Launch a fresh browser per test category (for suites that support it), keeping session-aging effects out of individual results")

    args = parser.parse_args()

    benchmarks = {}
    if args.benchmarks == "all":
        benchmarks = {name: benchmark for name, benchmark in available_benchmarks.items() if benchmark.get("default", True)}
    else:
        for benchmark_arg in args.benchmarks.split(","):
            assert benchmark_arg in available_benchmarks, f"Invalid benchmark argument: {benchmark_arg}"
            benchmarks[benchmark_arg] = available_benchmarks[benchmark_arg]

    params = []
    if args.iterations:
        params.append(("iterationCount", str(args.iterations)))

    if not Path(args.executable).is_file():
        print(f"Error: Executable '{args.executable}' not found.", file=sys.stderr)
        sys.exit(1)

    if args.browser == "chromium":
        ladybird_arguments = [args.executable, "--no-first-run", "--no-default-browser-check", "--disable-background-networking"]
        if args.jitless:
            ladybird_arguments += ["--js-flags=--jitless"]
        if not args.show_window:
            ladybird_arguments += ["--headless=new", "--window-size=1200,900"]
    else:
        # The WebKit suites' runner collects garbage before every test through the internals object, as it would through
        # WebKit's GCController; without it, the collection lands inside whichever test crosses the heap's threshold.
        ladybird_arguments = [args.executable, "--expose-internals-object"]
        if not args.show_window:
            ladybird_arguments += ["--headless=manual"]
    ladybird_arguments += args.browser_argument

    benchmarks_dir = Path(__file__).parent / "benchmarks"

    failed_benchmarks = []
    for benchmark in benchmarks:
        if args.benchmarks != "all" and benchmark not in args.benchmarks.split(","):
            continue
        if runner := available_benchmarks[benchmark].get("runner"):
            if not runner(benchmarks_dir / benchmark, args):
                failed_benchmarks.append(benchmark)
            continue
        runner_url = available_benchmarks[benchmark]["runner_url"]
        timeout = args.timeout if args.timeout is not None else available_benchmarks[benchmark].get("timeout", 10)
        benchmark_path = benchmarks_dir / benchmark
        if not benchmark_path.exists():
            print(f"Benchmark '{benchmark}' not found in benchmarks directory.", file=sys.stderr)
            sys.exit(1)
        server_root = benchmarks_dir / available_benchmarks[benchmark].get("server_root", benchmark)
        if args.split_suites and available_benchmarks[benchmark].get("split_by_directory"):
            categories = sorted(
                entry.name for entry in benchmark_path.iterdir()
                if entry.is_dir() and entry.name != "resources")
            for category in categories:
                category_params = params + [("category", category)]
                if not run_benchmark(server_root, runner_url, category_params, ladybird_arguments, timeout, verbose=args.verbose, browser=args.browser):
                    if benchmark not in failed_benchmarks:
                        failed_benchmarks.append(benchmark)
        elif not run_benchmark(server_root, runner_url, params, ladybird_arguments, timeout, verbose=args.verbose, browser=args.browser):
            failed_benchmarks.append(benchmark)

    # A benchmark that failed partway through leaves behind results for only some of its tests or iterations, which would
    # skew its totals; leave it out entirely so the benchmarks that did complete can still be reported.
    for benchmark in failed_benchmarks:
        test_results.pop(benchmark, None)
        benchmark_totals.pop(benchmark, None)
        benchmark_memory.pop(benchmark, None)

    # A benchmark is only in the results with both its times and its memory.
    for benchmark in test_results.keys() ^ benchmark_memory.keys():
        for results in (test_results, benchmark_totals, benchmark_memory):
            results.pop(benchmark, None)

    # Every result lists the same processes, also the ones that only some benchmarks have running at the end.
    processes = sorted({process for metrics in benchmark_memory.values() for launches in metrics.values()
                        for launch in launches for process in launch})
    memory_summaries = {benchmark: {metric: summarize_memory(launches, processes) for metric, launches in metrics.items()}
                        for benchmark, metrics in benchmark_memory.items()}

    test_times_data = []
    for benchmark, suites in test_results.items():
        for suite, tests in suites.items():
            for test_name, total in tests.items():
                mean_value = statistics.mean(total)
                std_dev = statistics.stdev(total) if len(total) > 1 else 0.0
                min_value = min(total)
                max_value = max(total)
                test_times_data.append([benchmark, suite, test_name, f"{mean_value:.4f} ± {std_dev:.4f}", f"{min_value:.4f} … {max_value:.4f}"])
    benchmark_scores_data = []
    for total in benchmark_totals.items():
        benchmark, values = total
        times = values["totalTime"]
        mean_time = statistics.mean(times)
        std_dev_time = statistics.stdev(times) if len(times) > 1 else 0.0
        min_time = min(times)
        max_time = max(times)
        test_times_data.append([benchmark, "Total", "", f"{mean_time:.4f} ± {std_dev_time:.4f}", f"{min_time:.4f} … {max_time:.4f}"])
        if "reported_score" in values:
            scores = values["reported_score"]
            mean_score = statistics.mean(scores)
            std_dev_score = statistics.stdev(scores) if len(scores) > 1 else 0.0
            min_score = min(scores)
            max_score = max(scores)
            benchmark_scores_data.append([benchmark, f"{mean_score:.2f} ± {std_dev_score:.2f}", f"{min_score:.2f} … {max_score:.2f}", f"{mean_time:.4f} ± {std_dev_time:.4f}", f"{min_time:.4f} … {max_time:.4f}"])
    print()
    print(tabulate(test_times_data, headers=["Benchmark", "Suite", "Test", "Mean ± σ (s)", "Range (s)"]))
    if benchmark_scores_data:
        print()
        print(tabulate(benchmark_scores_data, headers=["Benchmark", "Score Mean ± σ", "Score Range", "Time Mean ± σ (s)", "Time Range (s)"]))

    memory_data = []
    for benchmark, metrics in memory_summaries.items():
        for process in processes:
            memory_data.append([benchmark, process] + [format_megabytes(summary["processes"][process]) for summary in metrics.values()])
        memory_data.append([benchmark, "Total"] + [format_megabytes(summary) for summary in metrics.values()])
    if memory_data:
        print()
        print(tabulate(memory_data, headers=["Benchmark", "Process"] + [MEMORY_METRICS[metric] for metric in metrics]))

    # The format of this JSON output matches that generated by the js-benchmarks repository.
    formatted_results = {}
    for benchmark, suites in test_results.items():
        formatted_results[benchmark] = {}
        for suite, tests in suites.items():
            for test_name, runs in tests.items():
                key = f"{suite}/{test_name}" if suite else test_name
                mean_value = statistics.mean(runs)
                std_dev = statistics.stdev(runs) if len(runs) > 1 else 0.0
                min_value = min(runs)
                max_value = max(runs)
                formatted_results[benchmark][key] = {
                    "category": "Web",
                    "time": {
                        "mean": mean_value,
                        "stdev": std_dev,
                        "min": min_value,
                        "max": max_value,
                        "runs": runs
                    }
                }

        if benchmark in benchmark_totals:
            totals = benchmark_totals[benchmark]
            if "totalTime" in totals:
                times = totals["totalTime"]
                formatted_results[benchmark]["_total"] = {
                    "time": {
                        "mean": statistics.mean(times),
                        "stdev": statistics.stdev(times) if len(times) > 1 else 0.0,
                        "min": min(times),
                        "max": max(times),
                        "runs": times
                    }
                }
            if "reported_score" in totals:
                scores = totals["reported_score"]
                if "_total" not in formatted_results[benchmark]:
                    formatted_results[benchmark]["_total"] = {}
                formatted_results[benchmark]["_total"]["reported_score"] = {
                    "mean": statistics.mean(scores),
                    "stdev": statistics.stdev(scores) if len(scores) > 1 else 0.0,
                    "min": min(scores),
                    "max": max(scores),
                    "runs": scores
                }

    # Memory is in bytes.
    for benchmark, results in formatted_results.items():
        results["_total"].update(memory_summaries[benchmark])

    with open(args.output, "w") as f:
        json.dump(formatted_results, f, indent=4)

    if failed_benchmarks:
        message = f"The following benchmarks failed: {', '.join(failed_benchmarks)}"
        print(f"\nError: {message}", file=sys.stderr)
        # One failing benchmark must not keep the others' results from being reported, so this only exits with an error
        # if nothing completed. On GitHub Actions, an annotation keeps the failure visible on the run's summary page.
        if os.environ.get("GITHUB_ACTIONS") == "true":
            print(f"::error title=Benchmarks failed::{message}")
        if not test_results:
            sys.exit(1)

if __name__ == "__main__":
    main()
