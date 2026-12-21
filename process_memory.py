"""The memory footprint of a browser: every process it runs, and what they add up to.

On Linux the footprint of a process is its resident set less the pages it has freed with MADV_FREE, which stay resident
until the kernel needs them. On macOS it is phys_footprint, the number that Activity Monitor shows and that the system's
memory limits apply to. On Windows it is the private bytes of the process: the memory it has committed that no other
process can share, whether or not it is resident. macOS and Windows also keep track of its peak; Linux has no such
number.

On Linux, reading it makes the kernel walk the page tables of every process, which takes over ten milliseconds and holds
up page mapping in the browser meanwhile. So don't measure a browser that is running anything timed.
"""
import ctypes
import ctypes.util
import os
import re
import subprocess
import sys


class MemoryUnavailable(Exception):
    """The footprint of a running process can't be read, so there's no total to report."""


def footprint_from_smaps_rollup(text):
    """Resident bytes less lazily freed ones, or None for a process that has exited and has no mappings left."""
    fields = dict(re.findall(r"^(\w+):\s+(\d+) kB$", text, re.MULTILINE))
    if "Rss" not in fields:
        return None
    return (int(fields["Rss"]) - int(fields.get("LazyFree", 0))) * 1024


def process_tree(processes, root):
    """The pids of root and all its descendants, from {pid: (parent pid, name)}."""
    children = {}
    for pid, (parent, _) in processes.items():
        children.setdefault(parent, []).append(pid)
    tree = [root] if root in processes else []
    for pid in tree:
        tree += children.get(pid, [])
    return tree


class LinuxProcesses:
    def list(self):
        """{pid: (parent pid, name)} for every process on the machine."""
        processes = {}
        for entry in os.listdir("/proc"):
            if not entry.isdigit():
                continue
            try:
                with open(f"/proc/{entry}/stat", errors="replace") as f:
                    stat = f.read()
            except (FileNotFoundError, ProcessLookupError):
                continue
            # The second field is the name in parentheses, which may itself hold spaces and parentheses.
            before, _, after = stat.rpartition(")")
            processes[int(entry)] = (int(after.split()[1]), before.partition("(")[2])
        return processes

    def memory(self, pid):
        """{metric: bytes}, or None for a process that has exited."""
        with open(f"/proc/{pid}/smaps_rollup") as f:
            footprint = footprint_from_smaps_rollup(f.read())
        return None if footprint is None else {"end_memory": footprint}


class RUsageInfoV4(ctypes.Structure):
    """struct rusage_info_v4 from <sys/resource.h>."""
    _fields_ = [("ri_uuid", ctypes.c_uint8 * 16)] + [(name, ctypes.c_uint64) for name in (
        "ri_user_time", "ri_system_time", "ri_pkg_idle_wkups", "ri_interrupt_wkups", "ri_pageins", "ri_wired_size",
        "ri_resident_size", "ri_phys_footprint", "ri_proc_start_abstime", "ri_proc_exit_abstime",
        "ri_child_user_time", "ri_child_system_time", "ri_child_pkg_idle_wkups", "ri_child_interrupt_wkups",
        "ri_child_pageins", "ri_child_elapsed_abstime", "ri_diskio_bytesread", "ri_diskio_byteswritten",
        "ri_cpu_time_qos_default", "ri_cpu_time_qos_maintenance", "ri_cpu_time_qos_background",
        "ri_cpu_time_qos_utility", "ri_cpu_time_qos_legacy", "ri_cpu_time_qos_user_initiated",
        "ri_cpu_time_qos_user_interactive", "ri_billed_system_time", "ri_serviced_system_time", "ri_logical_writes",
        "ri_lifetime_max_phys_footprint", "ri_instructions", "ri_cycles", "ri_billed_energy", "ri_serviced_energy",
        "ri_interval_max_phys_footprint", "ri_runnable_time")]


class MacProcesses:
    RUSAGE_INFO_V4 = 4

    def __init__(self):
        self.libproc = ctypes.CDLL(ctypes.util.find_library("proc") or "/usr/lib/libproc.dylib", use_errno=True)
        self.libproc.proc_pid_rusage.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]

    def list(self):
        """{pid: (parent pid, name)} for every process on the machine."""
        output = subprocess.run(["ps", "-A", "-o", "pid=,ppid=,comm="], check=True, stdout=subprocess.PIPE,
                                encoding="utf-8", errors="replace").stdout
        processes = {}
        for line in output.splitlines():
            pid, parent, executable = line.split(None, 2)
            processes[int(pid)] = (int(parent), os.path.basename(executable))
        return processes

    def memory(self, pid):
        """{metric: bytes}"""
        info = RUsageInfoV4()
        if self.libproc.proc_pid_rusage(pid, self.RUSAGE_INFO_V4, ctypes.byref(info)) != 0:
            error = ctypes.get_errno()
            raise OSError(error, os.strerror(error))
        return {"end_memory": info.ri_phys_footprint, "peak_memory": info.ri_lifetime_max_phys_footprint}


class ProcessEntry32W(ctypes.Structure):
    """PROCESSENTRY32W from <tlhelp32.h>."""
    _fields_ = [("dwSize", ctypes.c_uint32), ("cntUsage", ctypes.c_uint32), ("th32ProcessID", ctypes.c_uint32),
                ("th32DefaultHeapID", ctypes.c_size_t), ("th32ModuleID", ctypes.c_uint32),
                ("cntThreads", ctypes.c_uint32), ("th32ParentProcessID", ctypes.c_uint32),
                ("pcPriClassBase", ctypes.c_int32), ("dwFlags", ctypes.c_uint32), ("szExeFile", ctypes.c_uint16 * 260)]


class ProcessMemoryCountersEx(ctypes.Structure):
    """PROCESS_MEMORY_COUNTERS_EX from <psapi.h>."""
    _fields_ = [("cb", ctypes.c_uint32), ("PageFaultCount", ctypes.c_uint32)] + [(name, ctypes.c_size_t) for name in (
        "PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage",
        "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage", "PrivateUsage")]


class WindowsProcesses:
    TH32CS_SNAPPROCESS = 0x2
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    ERROR_NO_MORE_FILES = 18
    ERROR_INVALID_PARAMETER = 87
    INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value

    def __init__(self):
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.kernel32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
        self.kernel32.CreateToolhelp32Snapshot.argtypes = [ctypes.c_uint32, ctypes.c_uint32]
        self.kernel32.Process32FirstW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        self.kernel32.Process32NextW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        self.kernel32.OpenProcess.restype = ctypes.c_void_p
        self.kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
        self.kernel32.K32GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32]
        self.kernel32.CloseHandle.argtypes = [ctypes.c_void_p]

    def list(self):
        """{pid: (parent pid, name)} for every process on the machine."""
        snapshot = self.kernel32.CreateToolhelp32Snapshot(self.TH32CS_SNAPPROCESS, 0)
        if snapshot == self.INVALID_HANDLE_VALUE:
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            processes = {}
            entry = ProcessEntry32W(dwSize=ctypes.sizeof(ProcessEntry32W))
            more = self.kernel32.Process32FirstW(snapshot, ctypes.byref(entry))
            while more:
                name = bytes(entry.szExeFile).decode("utf-16-le", errors="replace").partition("\0")[0]
                processes[entry.th32ProcessID] = (entry.th32ParentProcessID, name)
                more = self.kernel32.Process32NextW(snapshot, ctypes.byref(entry))
            error = ctypes.get_last_error()
            if error != self.ERROR_NO_MORE_FILES:
                raise ctypes.WinError(error)
            return processes
        finally:
            self.kernel32.CloseHandle(snapshot)

    def memory(self, pid):
        """{metric: bytes}, or None for a process that has exited."""
        process = self.kernel32.OpenProcess(self.PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not process:
            error = ctypes.get_last_error()
            if error == self.ERROR_INVALID_PARAMETER:
                return None
            raise ctypes.WinError(error)
        try:
            counters = ProcessMemoryCountersEx(cb=ctypes.sizeof(ProcessMemoryCountersEx))
            if not self.kernel32.K32GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb):
                raise ctypes.WinError(ctypes.get_last_error())
            return {"end_memory": counters.PrivateUsage, "peak_memory": counters.PeakPagefileUsage}
        finally:
            self.kernel32.CloseHandle(process)


def processes_of_this_platform():
    if sys.platform == "darwin":
        return MacProcesses()
    if sys.platform == "win32":
        return WindowsProcesses()
    return LinuxProcesses()


def measure_memory(root_pid, processes=None):
    """{metric: {process name: bytes}} for a process and all its descendants. Processes of the same name are added up:
    how many of a helper there are varies from run to run."""
    processes = processes or processes_of_this_platform()
    totals = {}
    try:
        listed = processes.list()
        for pid in process_tree(listed, root_pid):
            try:
                memory = processes.memory(pid)
            except (FileNotFoundError, ProcessLookupError):
                # The process exited after it was listed.
                continue
            name = listed[pid][1]
            for metric, size in (memory or {}).items():
                by_name = totals.setdefault(metric, {})
                by_name[name] = by_name.get(name, 0) + size
    except (OSError, subprocess.SubprocessError) as error:
        raise MemoryUnavailable(str(error)) from error
    if not totals:
        raise MemoryUnavailable("the browser has no running process")
    return totals
