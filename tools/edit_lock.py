#!/usr/bin/env python3
"""EDITING lock helper for the rebihalacska repo.

The repo is shared between András, Rebeka and their agents. Before editing
anything, check the root EDITING file; create it atomically while working and
remove it when done (end of turn / end of job / kanban finished).

Usage:
    python3 tools/edit_lock.py status
    python3 tools/edit_lock.py acquire <owner> <task...> [--force]
    python3 tools/edit_lock.py release <owner> [--force]
    python3 tools/edit_lock.py wait <owner> <task...> [--timeout 7200] [--interval 5]
"""
import argparse
import os
import sys
import time
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOCK = os.path.join(ROOT, "EDITING")


def now_iso():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def read_lock():
    try:
        with open(LOCK, "r", encoding="utf-8") as fh:
            return fh.read()
    except FileNotFoundError:
        return ""


def parse_lock(text):
    info = {}
    for line in text.splitlines():
        if ":" in line:
            key, _, value = line.partition(":")
            info[key.strip().lower()] = value.strip()
    return info


def clean(value):
    return " ".join(value.split())


def acquire(owner, task, force=False):
    owner = clean(owner)
    task = clean(task)
    if not owner or not task:
        raise SystemExit("owner and task are required")
    if os.path.exists(LOCK):
        text = read_lock()
        info = parse_lock(text)
        if info.get("owner") == owner:
            return True
        if not force:
            print("LOCKED")
            print(text.rstrip())
            return False
        print("FORCED over:", text.rstrip())
    payload = "EDITING\nowner: %s\nsince: %s\ntask: %s\n" % (owner, now_iso(), task)
    try:
        fd = os.open(LOCK, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        print("LOCKED (lost race)")
        print(read_lock().rstrip())
        return False
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.write(payload)
    print("ACQUIRED\n" + payload.rstrip())
    return True


def release(owner, force=False):
    owner = clean(owner)
    if not os.path.exists(LOCK):
        print("FREE (already released)")
        return True
    text = read_lock()
    info = parse_lock(text)
    if info.get("owner") != owner and not force:
        print("NOT OWNER — lock left untouched")
        print(text.rstrip())
        return False
    os.remove(LOCK)
    print("RELEASED")
    return True


def status():
    text = read_lock()
    if not text.strip():
        print("FREE")
        return True
    print("LOCKED")
    print(text.rstrip())
    return False


def guard(owner):
    """Exit 0 only when the repo is free or the lock is ours.

    Exit 2 when somebody else holds it — with the message an editor needs
    to see: who holds it, since when, what task, and to wait for release.
    """
    owner = clean(owner)
    text = read_lock()
    if not text.strip():
        print("FREE")
        return True
    info = parse_lock(text)
    if info.get("owner") == owner:
        print("OWN (" + owner + ")")
        return True
    print("LOCKED by %s since %s — task: %s" % (
        info.get("owner", "?"), info.get("since", "?"), info.get("task", "?")))
    print("Do not edit: wait until it is released (tools/edit_lock.py wait %s \"<task>\")." % owner)
    return False


def wait(owner, task, timeout, interval, force=False):
    deadline = time.monotonic() + timeout if timeout > 0 else None
    while True:
        if acquire(owner, task, force=force):
            return True
        if deadline is not None and time.monotonic() >= deadline:
            print("TIMEOUT waiting for EDITING lock")
            return False
        info = parse_lock(read_lock())
        print("waiting for %s since %s (task: %s)" % (
            info.get("owner", "?"), info.get("since", "?"), info.get("task", "?")), flush=True)
        time.sleep(interval)


def main():
    ap = argparse.ArgumentParser(description="Check/acquire/release the repo EDITING lock")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    p_grd = sub.add_parser("guard")
    p_grd.add_argument("owner")
    p_acq = sub.add_parser("acquire")
    p_acq.add_argument("owner")
    p_acq.add_argument("task", nargs="+")
    p_acq.add_argument("--force", action="store_true")
    p_rel = sub.add_parser("release")
    p_rel.add_argument("owner")
    p_rel.add_argument("--force", action="store_true")
    p_wait = sub.add_parser("wait")
    p_wait.add_argument("owner")
    p_wait.add_argument("task", nargs="+")
    p_wait.add_argument("--timeout", type=float, default=7200)
    p_wait.add_argument("--interval", type=float, default=5)
    p_wait.add_argument("--force", action="store_true")
    args = ap.parse_args()

    if args.cmd == "status":
        ok = status()
    elif args.cmd == "guard":
        ok = guard(args.owner)
    elif args.cmd == "acquire":
        ok = acquire(args.owner, " ".join(args.task), force=args.force)
    elif args.cmd == "release":
        ok = release(args.owner, force=args.force)
    else:
        ok = wait(args.owner, " ".join(args.task), args.timeout, args.interval, force=args.force)
    sys.exit(0 if ok else 2)


if __name__ == "__main__":
    main()
