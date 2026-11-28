#!/usr/bin/env python3
"""Tests for the parts of bench_pr.py that need no build and no browser: its argument checks, the cache seed a fresh
worktree gets, and which executables a relink covers."""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest

import bench_plan
import bench_pr

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH_PR = os.path.join(HERE, "bench_pr.py")


class Arguments(unittest.TestCase):
    def test_fewer_than_two_kept_rounds_is_refused_before_anything_runs(self):
        # One round per arm can't separate a change from noise. A bogus checkout makes sure that nothing but the
        # argument check gets a say.
        proc = subprocess.run([sys.executable, BENCH_PR, "--rounds", "1", "--dry-run", "--ladybird", "/nonexistent"],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 2, proc.stderr)
        self.assertIn("--rounds", proc.stderr)



class Revisions(unittest.TestCase):
    @staticmethod
    def make(tmp, commits):
        """A repo with a line of empty commits, and their SHAs in order."""
        subprocess.run(["git", "init", "-q", tmp], check=True)
        for i in range(commits):
            subprocess.run(["git", "-C", tmp, "-c", "user.name=bench", "-c", "user.email=bench@localhost", "commit",
                            "-q", "--allow-empty", "--no-verify", "--no-gpg-sign", "-m", f"c{i}"], check=True)
        return bench_pr.git(["rev-list", "--reverse", "HEAD"], tmp).split()

    def test_a_named_base_and_head_are_measured_as_named_without_asking_origin(self):
        # The repo has no origin at all, so a fetch or a merge-base with origin/master would fail.
        with tempfile.TemporaryDirectory() as tmp:
            shas = self.make(tmp, 3)
            self.assertEqual(bench_pr.resolve_revisions(tmp, False, "HEAD~2", "HEAD~1"), (shas[0], shas[1]))

    def test_a_named_head_ignores_uncommitted_changes_in_the_checkout(self):
        with tempfile.TemporaryDirectory() as tmp:
            shas = self.make(tmp, 2)
            with open(os.path.join(tmp, "tracked"), "w") as f:
                f.write("x")
            subprocess.run(["git", "-C", tmp, "add", "tracked"], check=True)
            self.assertEqual(bench_pr.resolve_revisions(tmp, False, shas[0], shas[1]), (shas[0], shas[1]))
            with self.assertRaises(SystemExit):
                bench_pr.resolve_revisions(tmp, False, shas[0])

    def test_a_base_that_names_no_commit_or_the_head_itself_is_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            shas = self.make(tmp, 1)
            with self.assertRaises(SystemExit):
                bench_pr.resolve_revisions(tmp, False, "no-such-rev", shas[0])
            with self.assertRaises(SystemExit):
                bench_pr.resolve_revisions(tmp, False, shas[0], "HEAD")


class FailingSuites(unittest.TestCase):
    """run_pair over a stand-in run_suite that fails for the arms given: per attempt, the set of arms that fail."""

    def run_pair(self, is_warmup, failures, compare=True):
        attempts = iter(failures)
        calls = []
        current = {}

        def fake_run_suite(executable, suite, iterations, out_path):
            arm = executable
            if not calls or calls[-1][0] == "head":
                current["failing"] = next(attempts)
            calls.append((arm, suite))
            return arm not in current["failing"]

        rnd = bench_plan.Round(index=0 if is_warmup else 1, is_warmup=is_warmup, order=("base", "head"))
        original = bench_pr.run_suite
        bench_pr.run_suite = fake_run_suite
        try:
            with tempfile.TemporaryDirectory() as archive, contextlib.redirect_stdout(io.StringIO()):
                return bench_pr.run_pair(rnd, "WebKitCSS", ["base", "head"], {"base": "base", "head": "head"}, 1,
                                         archive, "warmup" if is_warmup else "round 1/8", compare=compare), calls
        finally:
            bench_pr.run_suite = original

    def test_a_suite_that_fails_in_both_arms_both_times_in_the_warmup_is_left_out(self):
        outs, calls = self.run_pair(True, [{"base", "head"}, {"base", "head"}])
        self.assertIsNone(outs)
        # Both arms ran on both attempts, so the failure is known to be in both.
        self.assertEqual([arm for arm, _ in calls], ["base", "head", "base", "head"])

    def test_a_suite_that_only_the_base_fails_in_the_warmup_is_left_out_and_reported(self):
        outs, calls = self.run_pair(True, [{"base"}, {"base"}])
        self.assertEqual(outs, bench_pr.BASE_ONLY_FAILURE)
        self.assertEqual([arm for arm, _ in calls], ["base", "head", "base", "head"])

    def test_a_suite_that_only_the_head_fails_in_the_warmup_stops_the_run(self):
        with self.assertRaises(SystemExit):
            self.run_pair(True, [{"head"}, {"head"}])

    def test_a_suite_that_only_one_arm_fails_in_a_calibration_warmup_stops_the_run(self):
        # Both arms are the same revision, so a failure in just one of them is a stall, not a finding.
        with self.assertRaises(SystemExit):
            self.run_pair(True, [{"base"}, {"base"}], compare=False)

    def test_a_suite_that_only_the_base_fails_in_a_kept_round_stops_the_run(self):
        with self.assertRaises(SystemExit):
            self.run_pair(False, [{"base"}, {"base"}])

    def test_a_suite_that_fails_in_both_arms_in_a_kept_round_stops_the_run(self):
        with self.assertRaises(SystemExit):
            self.run_pair(False, [{"base", "head"}, {"base", "head"}])

    def test_a_suite_that_fails_in_each_arm_once_stops_the_run(self):
        # Neither arm failed both times, so the suite runs at both revisions; the failures were stalls, not a hang.
        with self.assertRaises(SystemExit):
            self.run_pair(True, [{"base"}, {"head"}])

    def test_a_failure_the_retry_clears_keeps_the_suite(self):
        outs, _ = self.run_pair(True, [{"base", "head"}, set()])
        self.assertEqual(sorted(outs), ["base", "head"])

class CacheSeed(unittest.TestCase):
    def test_a_fresh_worktree_gets_a_copy_of_the_source_tree_caches(self):
        # With whichever cp this platform has: macOS's clones on APFS, GNU's has no clone flag at all.
        with tempfile.TemporaryDirectory() as tmp:
            source_repo, tree = os.path.join(tmp, "source"), os.path.join(tmp, "tree")
            os.makedirs(os.path.join(source_repo, "Build/caches/ccache"))
            os.makedirs(os.path.join(tree, "Build"))
            with open(os.path.join(source_repo, "Build/caches/ccache/entry"), "w") as f:
                f.write("object")
            bench_pr.seed_caches(source_repo, tree)
            with open(os.path.join(tree, "Build/caches/ccache/entry")) as f:
                self.assertEqual(f.read(), "object")


class VcpkgClone(unittest.TestCase):
    def test_a_clone_comes_from_the_url_given(self):
        with tempfile.TemporaryDirectory() as tmp:
            upstream = VcpkgCheckout.make(os.path.join(tmp, "upstream"))
            checkout = os.path.join(tmp, "tree/Build/vcpkg")
            bench_pr.clone_vcpkg(os.path.join(tmp, "source"), checkout, url=upstream, delay=0)
            self.assertEqual(bench_pr.git(["rev-parse", "HEAD"], checkout), bench_pr.git(["rev-parse", "HEAD"], upstream))

    def test_a_clone_that_fails_every_time_stops_the_run_with_the_error_from_git(self):
        with tempfile.TemporaryDirectory() as tmp:
            checkout = os.path.join(tmp, "tree/Build/vcpkg")
            with self.assertRaises(SystemExit) as stop:
                bench_pr.clone_vcpkg(tmp, checkout, url=os.path.join(tmp, "missing"), delay=0)
            self.assertIn(checkout, str(stop.exception.code))
            self.assertIn("missing", str(stop.exception.code).split("\n", 1)[1])
            self.assertFalse(os.path.exists(checkout))


class VcpkgCheckout(unittest.TestCase):
    @staticmethod
    def make(tmp, baseline=None):
        """A tree whose vcpkg.json names the baseline, and a vcpkg checkout of one commit: the baseline, by default."""
        checkout = os.path.join(tmp, "Build/vcpkg")
        subprocess.run(["git", "init", "-q", checkout], check=True)
        subprocess.run(["git", "-C", checkout, "-c", "user.name=bench", "-c", "user.email=bench@localhost", "commit",
                        "-q", "--allow-empty", "--no-verify", "--no-gpg-sign", "-m", "ports"], check=True)
        with open(os.path.join(tmp, "vcpkg.json"), "w") as f:
            json.dump({"builtin-baseline": baseline or bench_pr.git(["rev-parse", "HEAD"], checkout)}, f)
        return checkout

    def test_a_checkout_at_the_tree_baseline_needs_no_steps(self):
        with tempfile.TemporaryDirectory() as tree:
            checkout = self.make(tree)
            self.assertEqual(bench_pr.vcpkg_steps(checkout, tree), [])

    def test_a_checkout_at_another_baseline_is_checked_out_at_the_tree_baseline_and_bootstrapped(self):
        # An arm's checkout stays at whatever baseline its tree named when the arm was last built, and a later commit
        # of the tree can name another.
        baseline = "20ceb8adbf0504d4b0d5e4058a32f9d4fc896391"
        with tempfile.TemporaryDirectory() as tree:
            checkout = self.make(tree, baseline)
            steps = bench_pr.vcpkg_steps(checkout, tree)
            self.assertEqual(steps[:2], [["git", "-C", checkout, "fetch", "origin"],
                                         ["git", "-C", checkout, "checkout", "--detach", baseline]])
            self.assertEqual(steps[2][1:], ["-disableMetrics"])
            self.assertEqual(os.path.dirname(steps[2][0]), checkout)


class RunLock(unittest.TestCase):
    @unittest.skipIf(bench_pr.fcntl is None, "no flock on this platform")
    def test_a_second_run_is_refused_while_the_first_holds_the_cache(self):
        with tempfile.TemporaryDirectory() as root:
            first, _ = bench_pr.hold_run_lock(root)
            self.assertIsNotNone(first)
            second, holder = bench_pr.hold_run_lock(root)
            self.assertIsNone(second)
            self.assertIn(f"pid {os.getpid()}", holder)
            first.close()
            third, _ = bench_pr.hold_run_lock(root)
            self.assertIsNotNone(third)
            third.close()


class RunnableExecutables(unittest.TestCase):
    @staticmethod
    def make(build, paths):
        for rel in paths:
            os.makedirs(os.path.join(build, os.path.dirname(rel)), exist_ok=True)
            open(os.path.join(build, rel), "w").close()

    def test_on_macos_every_binary_in_the_bundle_is_relinked_and_the_browser_last(self):
        # The browser's link command re-signs the bundle, so every helper has to be in place before it runs.
        with tempfile.TemporaryDirectory() as build:
            macos = "bin/Ladybird.app/Contents/MacOS"
            self.make(build, [f"{macos}/WebContent", f"{macos}/Ladybird", f"{macos}/Compositor"])
            BrowserNames.rules(build, f"build Ladybird: phony {macos}/Ladybird\n")
            self.assertEqual(bench_pr.runnable_executables(build, "Darwin"),
                             [f"{macos}/Compositor", f"{macos}/WebContent", f"{macos}/Ladybird"])

    def test_elsewhere_the_libexec_helpers_are_relinked_and_then_the_browser(self):
        with tempfile.TemporaryDirectory() as build:
            self.make(build, ["libexec/WebContent", "libexec/RequestServer", "bin/Ladybird"])
            BrowserNames.rules(build, "build Ladybird: phony bin/Ladybird\n")
            os.makedirs(os.path.join(build, "libexec/not-a-binary"))
            self.assertEqual(bench_pr.runnable_executables(build, "Linux"),
                             ["libexec/RequestServer", "libexec/WebContent", "bin/Ladybird"])

    def test_the_browser_renamed_ladybird_still_comes_last(self):
        # Since Ladybird's f23d3995acb and d55459a520d, the browser is ladybird and the helpers are ladybird-*.
        with tempfile.TemporaryDirectory() as build:
            macos = "bin/Ladybird.app/Contents/MacOS"
            self.make(build, [f"{macos}/ladybird-render", f"{macos}/ladybird", f"{macos}/ladybird-gpu"])
            self.assertEqual(bench_pr.runnable_executables(build, "Darwin"),
                             [f"{macos}/ladybird-gpu", f"{macos}/ladybird-render", f"{macos}/ladybird"])
        with tempfile.TemporaryDirectory() as build:
            self.make(build, ["libexec/ladybird-render", "libexec/ladybird-net", "bin/ladybird"])
            self.assertEqual(bench_pr.runnable_executables(build, "Linux"),
                             ["libexec/ladybird-net", "libexec/ladybird-render", "bin/ladybird"])


class BrowserNames(unittest.TestCase):
    @staticmethod
    def rules(build, text):
        with open(os.path.join(build, "build.ninja"), "w") as f:
            f.write(text)

    def test_the_names_come_from_the_rules_of_the_revision_built(self):
        with tempfile.TemporaryDirectory() as build:
            self.rules(build, "build Ladybird: phony bin/Ladybird.app/Contents/MacOS/Ladybird\n"
                              "build ladybird: phony bin/Ladybird.app/Contents/MacOS/Ladybird\n")
            self.assertEqual(bench_pr.browser_target(build), "Ladybird", "macOS rules from before the rename")
            self.assertEqual(bench_pr.browser_executable(build), "bin/Ladybird.app/Contents/MacOS/Ladybird")
        with tempfile.TemporaryDirectory() as build:
            self.rules(build, "build ladybird_impl: phony lib/libladybird_impl.a\nbuild ladybird: phony bin/ladybird\n")
            self.assertEqual(bench_pr.browser_target(build), "ladybird")
            self.assertEqual(bench_pr.browser_executable(build), "bin/ladybird")

    def test_a_reused_tree_measures_the_revision_built_rather_than_a_leftover(self):
        # A tree that built a revision from after the rename and then one from before holds both executables.
        with tempfile.TemporaryDirectory() as build:
            RunnableExecutables.make(build, ["bin/ladybird", "bin/Ladybird"])
            self.rules(build, "build Ladybird: phony bin/Ladybird\n")
            self.assertEqual(bench_pr.browser_executable(build, "Linux"), "bin/Ladybird")
            self.rules(build, "build ladybird: phony bin/ladybird\n")
            self.assertEqual(bench_pr.browser_executable(build, "Linux"), "bin/ladybird")

    def test_without_rules_the_names_are_the_current_ones(self):
        with tempfile.TemporaryDirectory() as build:
            self.assertEqual(bench_pr.browser_target(build), "ladybird")
            self.assertEqual(bench_pr.browser_executable(build, "Linux"), "bin/ladybird")
            self.assertEqual(bench_pr.browser_executable(build, "Darwin"), "bin/Ladybird.app/Contents/MacOS/ladybird")


if __name__ == "__main__":
    unittest.main(verbosity=2)
