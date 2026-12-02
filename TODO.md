# TODO

Open work and ideas. Delete an entry when it is done; delete the file when it is empty.

## Next

- [ ] **Make the rest of the Hangar Project-agnostic:** `planner`, `researcher`, `writer`.
      Decided: `writer` stays a Unit of its own (`implementer` is about code: names, errors,
      framework); it only loses its Project specifics to the Slot.
- [ ] **Check on the real Engine:** a Resume of a real Mission, a refusal by the usage limit,
      the Core reading files together with structured output, the list of worktrees in the
      start form of a `repository` Project.
- [ ] **Show what a running Pilot is doing.** Seen on 2026-11-20: the publisher failed on
      "PR not mergeable", and the Mission looked failed and finished, while a new Pilot was
      already merging `main` into the branch. The only sign of life in the UI was the Core
      marked as running. Minutes later the log and the status of the Pilot did show up, so
      the UI covers the case in part. To find first: in which stretch nothing is shown (a
      guess: while the Core decides after a failure and no Pilot runs yet). To decide: what
      to show there and how a failure that is being repaired differs on screen from one
      that waits for the user.
- [ ] **Stop a Loop that cannot change its result.** Seen on 2026-11-20: a test that fails
      the same way on the base branch sent the Loop to the implementer three times, and the
      Rules forbade the implementer to touch the file. To decide: who notices that the
      failure is outside the Task (the tester, by a run on the base branch, or the Core, by
      the same failure twice in a row) and that the user is asked at once.
- [ ] **A Pilot removes what it creates outside the Checkout.** Seen on 2026-11-20: a Pilot
      added a git worktree in the Mission folder to run a test on the base branch, left it
      there, and the Core asked the user to remove it by hand.

- [ ] **Tell running from done on the Clock.** On the card of a Slot both states have the
      same green badge (`MissionClock.tsx`, `bg-success/15 text-success`); only the pulse of
      `running` differs. The Universe already tells them apart: a running Slot is blue
      (`palette.work` / `running` in `world.ts`), a done one green. Give `running` on the
      Clock the blue of the Universe, so both pictures speak the same colours.

- [ ] **Show on the Clock when the Core is at work, and the Slot waiting for it.** The centre
      of the Clock shows only the state of the Mission ("Running"), so while the Core
      composes a prompt, judges a Check or takes a Resolution nothing on the Clock moves.
      The data is there: `agent.activity` of the slot `core` and `core.idle` fill
      `coreActivity` in the reducer, and the Universe already lights the Core by it. At the
      same time the current Slot shows `running`, but its Pilot does not run: `slot.started`
      is sent before the Core composes the prompt (`runner.ts`), and the Slot stays
      `running` while the Core judges its result. To do: a sign of the Core at work in the
      centre (no timer), and the Slot shown as waiting for the Core, with a name of its own
      (not `pending`, which means "has not run"). Only the ordered Slot waits; a Side Slot
      may really run beside the Core, so it keeps its own state.
- [ ] **A Dialog of the Core.** A click on the Core shows only statistics; a Slot also shows
      the dialog of its Pilot. The Core has none, on purpose: `reportCoreEvent` in
      `runner.ts` sends only signs of life and drops its text, tool calls and results.
      Worth seeing: the prompt the Core composed for each Slot, the files it read, why it
      decided on a Check or a Needs Attention. To decide: the Core has one session for the
      whole Mission, so its dialog is split by call ("prompt for implementer", "judge Check
      …", "resolution on tester"); its answers are structured JSON and are shown readable.
      Needs the runtime (send the events), the server (keep them as the transcript of
      `core`) and the web (a "Dialog" tab beside the statistics).

- [ ] **Let the Core decide which Slots a Loop round runs again.** Seen on 2026-12-02: the
      publisher looped back to the implementer over a merge conflict, the fix was a few
      imports, and the round still ran the reviewer and the tester in full. Today the only
      way past a Slot is `skipWhenDone`, fixed in the Assembly: such a Slot is passed by in
      every round, whatever the round changed. To decide: the Core judges per round, from
      what the target Slot changed in it (the diff of the round, its report), which done
      Slots in between may be passed by; which Slots allow it (a setting on the Slot, off
      by default, so a Slot whose Done Condition is a guarantee stays as it is); what the
      Commander sees (`slot.skipped` with the Core's reason) and that the final report
      names it. A Slot later in the round (CI in the publisher) may still cover what was
      passed by.

## Ideas

- [ ] **A context file that grows with the Missions.** A Slot keeps a file up to date (a
      glossary or the like), and the file is a Knowledge Source of the Project. To decide:
      where the file lives (the repository, seen by everyone, or outside it, where the Laws
      forbid a Pilot to write), which Slot writes it, and what is worth an entry (true for
      any Task of the Project and not already in `CLAUDE.md`).
