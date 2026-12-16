# Working in this repo — EDITING lock

This repo is shared by András, Rebeka and their agents (Hermes `@coder`,
`@webdesigner`, `@fermi`, kanban workers, and any other assistant). Only one
writer at a time.

## Rule: check `EDITING` before you touch anything

The root file `EDITING` exists **only while someone is editing the repo**. Its
contents say who has it, since when, and what they are doing:

```
EDITING
owner: coder
since: 2026-12-16T21:04:28+01:00
task: Koncertek naptár javítások
```

Before reading-for-edit, writing, committing or running a generator:

```bash
python3 tools/edit_lock.py status      # FREE (exit 0) or LOCKED (exit 2)
```

- **FREE** → take the lock first, then edit:
  `python3 tools/edit_lock.py acquire <owner> "<short task>"` (atomic; exit 2
  if someone got there first).
- **Guard before writing — the pushback.** Run
  `python3 tools/edit_lock.py guard <owner>` before the first write of any
  batch. It exits 0 only when the repo is free or the lock is yours; exit 2
  means **somebody else is editing**: stop, do not touch a file, do not
  commit, do not remove the lock. The command prints who holds it, since
  when and what task, plus the `wait` line to queue with; the lock stays
  until its owner releases it. An editor that skips the guard gets the same
  refusal from an agent or hook that does run it — the lock is not advisory
  to a second writer.
- **LOCKED by someone else** → **do not edit, do not commit, do not remove the
  lock.** Post a note / leave your request in the thread or kanban, and
  auto-continue later when the lock is released (next turn / next run, or
  `python3 tools/edit_lock.py wait <owner> "<task>"` in the background where
  the environment allows it). The same applies if András posts a new request
  in the group chat while Rebeka (or anyone) is already building: the running
  edit finishes first, then the queued request picks up from the new HEAD.
- **Release when done** — end of turn, end of your job, or when the kanban card
  finishes (whichever comes last):
  `python3 tools/edit_lock.py release <owner>`.
  If you abort, release it too. Never leave a lock behind after your turn.
- If the lock looks stale (e.g. older than ~2 hours, or the owner is clearly
  gone), confirm with that owner or András before
  `python3 tools/edit_lock.py release <owner> --force`; do not force-release
  someone else's active work.
- Re-entering as the same owner is allowed (`acquire` refreshes the timestamp
  and task).

## What the lock does not do

It is a convention, not an OS mutex: it does not stop anyone who ignores it.
It keeps edits clean as long as everyone runs the check first. Release the lock
**after** committing so the next writer starts from your commit.

The lock file is local only: it is in `.gitignore`, `.vercelignore`, and
`serve.py` denies it, so it is never committed or served. `tools/edit_lock.py`
is the helper (not deployed).
