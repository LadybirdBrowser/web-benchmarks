import ctypes
import subprocess
import sys
import unittest

import run
from process_memory import (MemoryUnavailable, ProcessEntry32W, ProcessMemoryCountersEx, RUsageInfoV4,
                            footprint_from_smaps_rollup, measure_memory, process_tree)

ROLLUP = """\
00400000-7ffd1000 ---p 00000000 00:00 0                                  [rollup]
Rss:                1000 kB
Pss:                 700 kB
Pss_Anon:            600 kB
LazyFree:            300 kB
"""


class FakeProcesses:
    def __init__(self, processes):
        self.processes = processes

    def list(self):
        return {pid: (parent, name) for pid, (parent, name, _) in self.processes.items()}

    def memory(self, pid):
        memory = self.processes[pid][2]
        if isinstance(memory, Exception):
            raise memory
        return memory


class FootprintTest(unittest.TestCase):
    def test_lazily_freed_pages_do_not_count(self):
        self.assertEqual(footprint_from_smaps_rollup(ROLLUP), 700 * 1024)

    def test_exited_process_has_no_footprint(self):
        self.assertIsNone(footprint_from_smaps_rollup(""))

    def test_layout_of_the_macos_struct(self):
        self.assertEqual(ctypes.sizeof(RUsageInfoV4), 296)
        self.assertEqual(RUsageInfoV4.ri_phys_footprint.offset, 72)
        self.assertEqual(RUsageInfoV4.ri_lifetime_max_phys_footprint.offset, 240)

    @unittest.skipUnless(ctypes.sizeof(ctypes.c_void_p) == 8, "the layout is that of 64-bit Windows")
    def test_layout_of_the_windows_structs(self):
        self.assertEqual(ctypes.sizeof(ProcessEntry32W), 568)
        self.assertEqual(ProcessEntry32W.th32ParentProcessID.offset, 32)
        self.assertEqual(ProcessEntry32W.szExeFile.offset, 44)
        self.assertEqual(ctypes.sizeof(ProcessMemoryCountersEx), 80)
        self.assertEqual(ProcessMemoryCountersEx.PeakPagefileUsage.offset, 64)
        self.assertEqual(ProcessMemoryCountersEx.PrivateUsage.offset, 72)


class ProcessTreeTest(unittest.TestCase):
    def test_descendants_only(self):
        processes = {1: (0, "init"), 10: (1, "a"), 11: (10, "b"), 12: (11, "c"), 20: (1, "d")}
        self.assertEqual(process_tree(processes, 10), [10, 11, 12])

    def test_missing_root(self):
        self.assertEqual(process_tree({1: (0, "init")}, 10), [])


class MeasureMemoryTest(unittest.TestCase):
    def test_processes_of_the_same_name_are_added_up(self):
        fake = FakeProcesses({10: (1, "hub", {"end_memory": 5, "peak_memory": 9}),
                              11: (10, "image", {"end_memory": 6, "peak_memory": 6}),
                              12: (10, "image", {"end_memory": 7, "peak_memory": 8})})
        self.assertEqual(measure_memory(10, fake), {"end_memory": {"hub": 5, "image": 13},
                                                    "peak_memory": {"hub": 9, "image": 14}})

    def test_process_that_exits_meanwhile_is_left_out(self):
        fake = FakeProcesses({10: (1, "hub", {"end_memory": 5}), 11: (10, "net", ProcessLookupError()),
                              12: (10, "gpu", None)})
        self.assertEqual(measure_memory(10, fake), {"end_memory": {"hub": 5}})

    def test_unreadable_process_gives_no_partial_total(self):
        fake = FakeProcesses({10: (1, "hub", {"end_memory": 5}), 11: (10, "net", PermissionError())})
        with self.assertRaises(MemoryUnavailable):
            measure_memory(10, fake)

    def test_exited_browser(self):
        with self.assertRaises(MemoryUnavailable):
            measure_memory(10, FakeProcesses({}))

    @unittest.skipUnless(sys.platform in ("darwin", "linux", "win32"), "needs a footprint reader")
    def test_real_process(self):
        size = 64 * 1024 * 1024
        script = f"b = b'x' * {size}; print('ready', flush=True); input(); del b; print('freed', flush=True); input()"
        with subprocess.Popen([sys.executable, "-c", script], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
            child.stdout.readline()
            used = measure_memory(child.pid)
            child.stdin.write(b"\n")
            child.stdin.flush()
            child.stdout.readline()
            freed = measure_memory(child.pid)
            child.communicate(b"\n")
        self.assertTrue(size <= sum(used["end_memory"].values()) < 2 * size)
        self.assertLess(sum(freed["end_memory"].values()), size)
        if sys.platform in ("darwin", "win32"):
            self.assertTrue(size <= sum(freed["peak_memory"].values()) < 2 * size)


class SummaryTest(unittest.TestCase):
    def test_process_that_is_not_running_counts_as_zero(self):
        summary = run.summarize_memory([{"hub": 4, "image": 6}, {"hub": 8}], ["gpu", "hub", "image"])
        self.assertEqual(summary["runs"], [10, 8])
        self.assertEqual({name: process["runs"] for name, process in summary["processes"].items()},
                         {"gpu": [0, 0], "hub": [4, 8], "image": [6, 0]})
        self.assertEqual(sum(process["mean"] for process in summary["processes"].values()), summary["mean"])


if __name__ == "__main__":
    unittest.main()
