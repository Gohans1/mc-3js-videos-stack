"""Run one command inside a Windows job object and write what it cost: job.py spec.json"""

import ctypes
import json
import os
import subprocess
import sys
import threading
import time
from ctypes import wintypes

import psutil

TICK_S = 0.1
SAMPLE_S = 1.0
BEFORE_S = 2.0
CREATE_SUSPENDED = 0x4
CREATE_NO_WINDOW = 0x08000000
KILL_ON_JOB_CLOSE = 0x2000
ACCOUNTING, PROCESS_IDS, EXTENDED_LIMITS = 8, 3, 9

kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
kernel32.CreateJobObjectW.restype = wintypes.HANDLE
kernel32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
kernel32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
kernel32.QueryInformationJobObject.argtypes = [
    wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p]
kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
kernel32.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]


class BasicLimits(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD), ("SchedulingClass", wintypes.DWORD)]


class IoCounters(ctypes.Structure):
    _fields_ = [(name, ctypes.c_uint64) for name in (
        "ReadOps", "WriteOps", "OtherOps", "ReadBytes", "WriteBytes", "OtherBytes")]


class ExtendedLimits(ctypes.Structure):
    _fields_ = [
        ("Basic", BasicLimits), ("Io", IoCounters), ("ProcessMemoryLimit", ctypes.c_size_t),
        ("JobMemoryLimit", ctypes.c_size_t), ("PeakProcessMemoryUsed", ctypes.c_size_t),
        ("PeakJobMemoryUsed", ctypes.c_size_t)]


class Accounting(ctypes.Structure):
    _fields_ = [
        ("UserTime", ctypes.c_int64), ("KernelTime", ctypes.c_int64), ("PeriodUserTime", ctypes.c_int64),
        ("PeriodKernelTime", ctypes.c_int64), ("PageFaults", wintypes.DWORD), ("Processes", wintypes.DWORD),
        ("Active", wintypes.DWORD), ("Terminated", wintypes.DWORD), ("Io", IoCounters)]


class ProcessIds(ctypes.Structure):
    _fields_ = [("Assigned", wintypes.DWORD), ("Listed", wintypes.DWORD), ("Ids", ctypes.c_size_t * 512)]


class ProcessEntry(ctypes.Structure):
    _fields_ = [
        ("Size", wintypes.DWORD), ("Usage", wintypes.DWORD), ("Pid", wintypes.DWORD),
        ("HeapId", ctypes.c_size_t), ("ModuleId", wintypes.DWORD), ("Threads", wintypes.DWORD),
        ("Parent", wintypes.DWORD), ("Priority", ctypes.c_long), ("Flags", wintypes.DWORD),
        ("Name", wintypes.WCHAR * 260)]


kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessEntry)]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]


def process_names():
    snapshot = kernel32.CreateToolhelp32Snapshot(0x2, 0)
    entry = ProcessEntry()
    entry.Size = ctypes.sizeof(entry)
    names = {}
    more = kernel32.Process32FirstW(snapshot, ctypes.byref(entry))
    while more:
        names[entry.Pid] = entry.Name.lower()
        more = kernel32.Process32NextW(snapshot, ctypes.byref(entry))
    kernel32.CloseHandle(snapshot)
    return names


def checked(ok):
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())
    return ok


def create_job():
    job = checked(kernel32.CreateJobObjectW(None, None))
    limits = ExtendedLimits()
    limits.Basic.LimitFlags = KILL_ON_JOB_CLOSE
    checked(kernel32.SetInformationJobObject(job, EXTENDED_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)))
    return job


def query(job, kind, into):
    checked(kernel32.QueryInformationJobObject(job, kind, ctypes.byref(into), ctypes.sizeof(into), None))
    return into


def cpu_seconds(accounting):
    return (accounting.UserTime + accounting.KernelTime) / 1e7


class Gpu:
    def __init__(self):
        self.last = None
        try:
            self.child = subprocess.Popen(
                ["nvidia-smi", "--query-gpu=utilization.gpu,memory.used", "--format=csv,noheader,nounits",
                 "-lms", "500"], stdout=subprocess.PIPE, text=True, creationflags=CREATE_NO_WINDOW)
        except OSError:
            self.child = None
            return
        checked(kernel32.AssignProcessToJobObject(create_job(), int(self.child._handle)))
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for line in self.child.stdout:
            parts = [p.strip() for p in line.split(",")]
            if len(parts) == 2 and parts[0].isdigit() and parts[1].isdigit():
                self.last = (int(parts[0]), int(parts[1]))

    def stop(self):
        if self.child:
            self.child.kill()


class Load:
    def __init__(self, gpu):
        self.gpu = gpu
        defender = next((pid for pid, name in process_names().items() if name == "msmpeng.exe"), None)
        self.defender = None if defender is None else psutil.Process(defender)
        self.ncpu = psutil.cpu_count()
        self.at = time.time()
        self.defender_s = self.defender_seconds()
        self.ours_s = 0.0
        psutil.cpu_percent(None)

    def defender_seconds(self):
        try:
            times = self.defender.cpu_times()
            return times.user + times.system
        except (AttributeError, psutil.Error):
            return None

    def sample(self, ours_s, own_pids):
        now = time.time()
        dt = max(now - self.at, 1e-6)
        busy = psutil.cpu_percent(None)
        ours = 100 * (ours_s - self.ours_s) / (dt * self.ncpu)
        defender_s = self.defender_seconds()
        chromes = sum(
            1 for pid, name in process_names().items()
            if name in ("chrome.exe", "chrome-headless-shell.exe") and pid not in own_pids)
        sample = {
            "t": round(now * 1000),
            "cpu": busy,
            "otherCpu": round(max(0.0, busy - ours), 1),
            "freeRamMb": psutil.virtual_memory().available // (1 << 20),
            "otherChromes": chromes,
            "defenderCores": None if defender_s is None or self.defender_s is None
            else round((defender_s - self.defender_s) / dt, 2),
            "gpu": self.gpu.last[0] if self.gpu.last else None,
            "vramMb": self.gpu.last[1] if self.gpu.last else None,
        }
        self.at, self.ours_s, self.defender_s = now, ours_s, defender_s
        return sample


class LockWatch:
    def __init__(self, path, own_pids):
        self.path = path
        self.own_pids = own_pids
        self.tickets = {}
        self.holds = {}
        self.holding = None

    def waiting(self):
        return self.holding is None and any(not t.get("gone") for t in self.tickets.values())

    def tick(self):
        now = round(time.time() * 1000)
        try:
            names = [n for n in os.listdir(self.path + ".queue") if n.endswith(".ticket")]
        except OSError:
            names = []
        for name in names:
            parts = name.split("-")
            if name not in self.tickets and len(parts) > 3 and self.own_pids(int(parts[2])):
                self.tickets[name] = {"pid": int(parts[2]), "askedAt": int(parts[0])}
        for name, ticket in self.tickets.items():
            if name not in names:
                ticket["gone"] = True
        try:
            with open(self.path, encoding="utf-8") as f:
                lock = json.load(f)
        except (OSError, ValueError):
            lock = None
        token = lock.get("token") if lock and self.own_pids(lock.get("pid")) else None
        if self.holding and self.holding != token:
            self.holds[self.holding]["goneAt"] = now
            self.holding = None
        if token and token not in self.holds:
            self.holds[token] = {
                "pid": lock["pid"], "askedAt": lock.get("askedAt"), "startedAt": lock["startedAt"], "goneAt": None}
        if token:
            self.holding = token

    def close(self):
        if self.holding:
            self.holds[self.holding]["goneAt"] = round(time.time() * 1000)


def files_under(folder):
    found = []
    for root, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".")]
        for name in files:
            path = os.path.join(root, name)
            stat = os.stat(path)
            found.append({"file": os.path.relpath(path, folder).replace("\\", "/"),
                          "mtimeMs": stat.st_mtime * 1000, "size": stat.st_size})
    return found


def main():
    with open(sys.argv[1], encoding="utf-8") as f:
        spec = json.load(f)
    gpu = Gpu()
    job = create_job()
    seen_pids = set()

    def job_pids():
        ids = query(job, PROCESS_IDS, ProcessIds())
        return {ids.Ids[i] for i in range(ids.Listed)}

    def own(pid):
        if pid not in seen_pids:
            seen_pids.update(job_pids())
        return pid in seen_pids

    load = Load(gpu)
    before = []
    for _ in range(int(BEFORE_S / SAMPLE_S)):
        time.sleep(SAMPLE_S)
        before.append(load.sample(0.0, set()))
    while spec.get("startAt") and time.time() < spec["startAt"]:
        time.sleep(0.01)

    watch = LockWatch(spec["lockPath"], own)
    owner = psutil.Process(spec["ownerPid"])
    hold_limit_ms = spec.get("holdLimitS", float("inf")) * 1000

    def job_cpu():
        return cpu_seconds(query(job, ACCOUNTING, Accounting()))

    samples, timed_out, waited, waited_cpu, waiting_from = [], False, 0.0, 0.0, None
    with open(spec["log"], "wb") as log:
        start = time.time()
        child = subprocess.Popen(
            spec["argv"], cwd=spec["cwd"], stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
            creationflags=CREATE_SUSPENDED | CREATE_NO_WINDOW)
        checked(kernel32.AssignProcessToJobObject(job, int(child._handle)))
        psutil.Process(child.pid).resume()
        stop = threading.Event()

        def keep_sampling():
            while not stop.wait(SAMPLE_S):
                alive = job_pids()
                seen_pids.update(alive)
                accounting = query(job, ACCOUNTING, Accounting())
                sample = load.sample(cpu_seconds(accounting), set(seen_pids))
                names = process_names()
                sample["tree"] = {
                    "cpuS": round(cpu_seconds(accounting), 2), "readMb": round(accounting.Io.ReadBytes / 1e6, 1),
                    "alive": sorted(names.get(pid, "?") for pid in alive)}
                samples.append(sample)

        sampler = threading.Thread(target=keep_sampling, daemon=True)
        sampler.start()
        last = start
        while child.poll() is None:
            time.sleep(TICK_S)
            now = time.time()
            watch.tick()
            waiting = watch.waiting()
            if waiting:
                waited += now - last
            last = now
            if waiting and waiting_from is None:
                waiting_from = job_cpu()
            elif not waiting and waiting_from is not None:
                waited_cpu += job_cpu() - waiting_from
                waiting_from = None
            held_ms = now * 1000 - watch.holds[watch.holding]["startedAt"] if watch.holding else 0
            over = now - start - waited > spec["ownLimitS"] or now - start > spec["totalLimitS"]
            if over or held_ms > hold_limit_ms or not owner.is_running():
                timed_out = True
                kernel32.TerminateJobObject(job, 1)
                child.wait(30)
        end = time.time()
    if waiting_from is not None:
        waited_cpu += job_cpu() - waiting_from
    watch.close()
    stop.set()
    sampler.join(5)

    deadline = time.time() + 10
    while query(job, ACCOUNTING, Accounting()).Active and time.time() < deadline:
        time.sleep(TICK_S)
    accounting = query(job, ACCOUNTING, Accounting())
    peak = query(job, EXTENDED_LIMITS, ExtendedLimits()).PeakJobMemoryUsed
    leftovers = accounting.Active
    kernel32.TerminateJobObject(job, 0)
    gpu.stop()

    result = {
        "startMs": round(start * 1000), "endMs": round(end * 1000), "exit": child.returncode,
        "timedOut": timed_out, "leftovers": leftovers, "processes": accounting.Processes,
        "cpuS": round(cpu_seconds(accounting), 2), "waitCpuS": round(waited_cpu, 2),
        "readMb": round(accounting.Io.ReadBytes / 1e6, 1),
        "writeMb": round(accounting.Io.WriteBytes / 1e6, 1), "peakMb": round(peak / 1e6),
        "tickets": [{"pid": t["pid"], "askedAt": t["askedAt"]} for t in watch.tickets.values()],
        "holds": list(watch.holds.values()), "before": before, "samples": samples,
        "files": files_under(os.path.join(spec["cwd"], "renders")),
    }
    with open(spec["out"], "w", encoding="utf-8") as f:
        json.dump(result, f)


main()
