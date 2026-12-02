# Remote: follow and steer the Missions of a Base from another device

**ADRs:** ../../adr/0019-a-remote-is-a-window-into-a-base.md, ../../adr/0020-private-network-instead-of-a-login.md
**Status:** draft

## Problem Statement

The Commander starts a Mission on the home machine in the morning and leaves for work. A Pilot asks a question in the first minutes, or the Core hands the Mission over as Needs Attention, and the Mission waits until the evening: a whole day is lost. When a Mission is Completed during the day, the next one cannot be started until the Commander is back at that machine. Today the system can be seen and steered only from the machine it runs on.

The Commander has several devices: the home machine where the Missions run, a second personal laptop, a phone, and a work laptop that runs its own, unrelated Missions. They want to look at the home Missions and act on them from the second laptop and from the phone, wherever they are.

## Goal and Success Criteria

The Commander can follow, answer, steer and start the Missions of the home machine from another device, from any network.

Done when:

- From a phone on mobile internet the Commander sees within seconds which Missions wait for them, answers a Human Checkpoint, and the Mission goes on.
- From a phone the Commander sees that a Mission is Completed and starts the next one from an existing Assembly without touching the home machine.
- Nothing that is not about Missions (Units, Assemblies, Project Profiles, Export and Import) can be read or changed from another device.
- The system cannot be reached from the public internet, and a page of another site cannot read or steer it.
- Everything at the home machine looks and works as before.

## Solution

Two new words. The **Base** is the machine a system runs on. A **Remote** is the view of the Missions of one Base that the Commander opens from another device.

The Commander publishes the Remote of the home Base inside their private network with one command, described in the README. On the phone or the second laptop, both in that network, they open the address of the Base and get the Remote: a small view of its own with three screens.

1. **Missions.** Every Mission that was not dismissed, with its state, Project, Assembly, the Slot it stands at and how long it has run. Missions that wait for the Commander stand first. A Mission is started from here.
2. **Mission.** Where the Mission is: its Slots in order with their states. The question of a Human Checkpoint and the place to answer it. The explanation of Needs Attention and Retry with a note. Stop, Resume, Dismiss. The transcript, live. The final report of a Completed Mission. Described below.
3. **Start.** The same choices as at the Base: Project, Assembly, Task, Checkout where the Workspace is a repository, title and Work Item ID.

### The Mission screen

The screen is designed for a phone held upright; a laptop shows the same blocks side by side.

The page itself is the progress. From top to bottom:

- **Header**: the title, the state, "Slot 3 of 5", the cost so far, and a menu with Stop and Dismiss.
- **Signal**, only when there is one: a card that says what happened and on which Slot (a Human Checkpoint, Needs Attention, Stopped with its reason and Resume, Waiting for usage with the time the Mission goes on). When the Mission is Completed, a result card stands here instead, with the link to the Pull Request and the way into the final report.
- **The Assembly as a vertical list**: the Core first, then the Slots in order. A Slot that is done takes one line; the current Slot is unfolded and carries its summary (what it does right now, the Attempt, the round of its Loop, its Sub-pilots and Side Slots); the Slots still to come are dimmed. An Exit Point is marked on its Slot.

```
 Voltron / pr-flow        ● running   ⋯
 Slot 3 of 5 · $4.20
┌─────────────────────────────────┐
│ ⚠ reviewer waits for your answer →│
└─────────────────────────────────┘
 ◆ Core                            →
 ✓ analyst                         →
 ✓ implementer        Attempt 2    →
┌─────────────────────────────────┐
│ ● reviewer      ↩ round 2 of 3  │
│   Running tests… 30 s           │
│   ↳ security-checker ✓          │
│   ↳ changelog ●  (Side Slot)    │
│                        open  →  │
└─────────────────────────────────┘
 ○ tester
 ○ publisher                  ⚑ exit
```

Nothing is typed on this screen. Everything the Commander says to a Slot is said in its **panel**. Tapping a row (the Core, a Slot, a Sub-pilot, a Side Slot) or the signal opens the panel, which on a phone covers the whole screen and is left with "back".

- **The panel of a Slot** reads like a conversation: the transcript from top to bottom, in the same sections per execution as at the Base, following its end by itself. When the Slot waits for the Commander, the question is the last thing in it and the answer is given at the bottom of the screen. Several questions are asked one at a time, each with its options and a field for an own answer, and all answers are sent together. Needs Attention works the same way: the Core's explanation and the failed Checks come last, the note and Retry are at the bottom.
- **The panel of the Core** shows the Mission as a whole: its state, the Core's explanation, the final report, and the tables of Slots (Attempts, Loops, cost) and Side Slots.
- **The panel of a Sub-pilot** shows the transcript of that agent; **the panel of a Side Slot** shows its status, its note, its transcript, and Stop or Run again.

On a laptop the list stands on the left and the panel on the right, always open; until the Commander picks something else it follows the current Slot, as at the Base. On a phone the panel never opens by itself.

The Remote keeps nothing: what it shows lives on the Base. When the Base cannot be reached, the Remote says so and shows nothing from the past. On a phone it can be added to the home screen and opens full screen.

The full system (the Universe, the clock, the editors, Export and Import) stays at the Base and is not reachable from any other device. The work laptop stays a Base of its own system; the two systems never meet.

## User Stories

1. As the Commander away from home, I want to see the list of the Missions of my Base, so that I know what is running without being there.
2. As the Commander, I want Missions that wait for me to stand first in the list, so that I see at a glance where I am needed.
3. As the Commander, I want to see for each Mission its state, Project, Assembly, current Slot and running time, so that I can tell Missions apart on a small screen.
4. As the Commander, I want to open a Mission and see its Slots in order with their states, so that I know how far it got.
5. As the Commander, I want to see the Sub-pilots, the Side Slots and the Loop counts of a Slot, so that the Remote tells me the same as the Base.
6. As the Commander, I want to read the question of a Human Checkpoint and answer it, so that the Mission does not wait until the evening.
7. As the Commander, I want to read why a Mission is in Needs Attention and send Retry with a note, so that I can decide what the Core could not.
8. As the Commander, I want to Stop a running Mission, so that I can end work that goes wrong before it costs more.
9. As the Commander, I want to Resume a Stopped Mission, also one interrupted by a restart of the Base, so that an interruption does not cost the day.
10. As the Commander, I want to Dismiss a Completed or Stopped Mission, so that the list stays short.
11. As the Commander, I want to run and stop a Side Slot, so that nothing a Mission offers at the Base is missing when I am away.
12. As the Commander, I want to read the live transcript of a Slot and of the Core, so that I can judge a question or a problem before I answer.
13. As the Commander, I want to see the final report of a Completed Mission and follow the link to its Pull Request, so that I can review the result from where I am.
14. As the Commander, I want to see that a Mission is Waiting for usage and when it goes on, so that I do not mistake it for a Mission that is stuck.
15. As the Commander, I want to start a Mission from an existing Assembly, so that the next one runs as soon as the previous one is Completed.
16. As the Commander, I want to give the Task as typed text or as the path of documents that already lie on the Base, so that starting works the same as at the Base.
17. As the Commander, I want to pick a Checkout and see which ones are busy, so that I do not start a Mission where another one works.
18. As the Commander, I want a start that cannot happen (a busy Checkout, a missing folder) to be refused with a clear reason, so that I can correct it from the phone.
19. As the Commander, I want every open view, at the Base and on any Remote, to show the same live state, so that an answer given on the phone is seen on the laptop at once.
20. As the Commander, I want an action that is no longer possible (the question was already answered, the Mission was already stopped) to be refused with a clear message, so that two open views never confuse me.
21. As the Commander, I want the Remote to say plainly that the Base cannot be reached and to try again by itself, so that I never read an old state as the current one.
22. As the Commander, I want the Remote to show the current state again after my phone was asleep, so that I do not have to reload it.
23. As the Commander, I want the Remote to be comfortable on a phone and to use the width of a laptop, so that one view serves both of my devices.
24. As the Commander, I want to add the Remote to the home screen of my phone and open it full screen, so that it is one tap away.
25. As the Commander, I want the Remote to work without the 3D picture, so that it opens fast on a phone.
26. As the Commander, I want the editors, Export and Import to be unreachable from another device, so that a lost phone cannot change my Units, Assemblies or Project Profiles.
27. As the Commander, I want the system never to be reachable from the public internet, so that nobody else can steer agents that hold my credentials.
28. As the Commander, I want a page of any other site to be unable to read or steer my Missions, so that browsing on a device in my network is safe.
29. As the Commander, I want to publish the Remote with one documented command and take it back with another, so that I decide when my Base can be reached.
30. As the Commander at the Base, I want everything to look and work as before, so that the Remote costs me nothing where I already work.
31. As the Commander on the work laptop, I want its system to stay entirely separate from the home one, so that work Missions and personal Missions never mix.
32. As the Commander opening a Mission on my phone, I want to see at once whether it needs me, so that I do not have to search for it.
33. As the Commander, I want the whole Assembly as one vertical list with the current Slot unfolded, so that I see where the Mission is and what happens now without a tap.
34. As the Commander, I want to see that the work went back and which round of a Loop this is, so that I can tell progress from circling.
35. As the Commander, I want to see what the current Slot is doing right now and when it has been silent for too long, so that I notice a Mission that hangs.
36. As the Commander, I want a tap on the signal to bring me to the place where I answer, so that acting takes two taps.
37. As the Commander, I want to read what the Slot did just before it asked, on the same screen where I answer, so that I answer with the context in front of me.
38. As the Commander, I want several questions of one Human Checkpoint to come one at a time with their options, so that I do not miss one on a small screen.
39. As the Commander, I want to see what a Mission has cost so far, so that I can stop one that costs more than it is worth.
40. As the Commander, I want Stop and Dismiss out of the way of my thumb, so that I do not end a Mission by scrolling.
41. As the Commander on a laptop, I want the list and the panel side by side with the panel following the current Slot, so that the wider screen is used.

## Requirements

### Functional

1. The system offers a Remote: a view of the Missions of the Base, separate from the full view of the system.
2. The Remote lists every Mission that was not dismissed, with its state, Project, Assembly, current Slot and running time.
3. The list places Missions at a Human Checkpoint or in Needs Attention before all others.
4. The Remote shows one Mission: its state, and its Slots in order with their states, their Sub-pilots, their Side Slots and their Loop counts.
5. The Remote shows the question of a Human Checkpoint and sends the Commander's answer.
6. The Remote shows the explanation of Needs Attention and sends Retry with an optional note.
7. The Remote offers Stop, Resume and Dismiss on a Mission under the same rules as the Base.
8. The Remote offers running and stopping a Side Slot under the same rules as the Base.
9. The Remote shows the live transcript of a selected Slot and of the Core, with the same content as the Base.
10. The Remote shows the final report of a Completed Mission and the link to its Pull Request where there is one.
11. The Remote shows Waiting for usage with the time the Mission goes on.
12. The Remote starts a Mission from its Missions screen: the Commander chooses a Project, an Assembly, a Task, a Checkout where the Workspace is a repository, and optionally a title and a Work Item ID.
13. A Task given from the Remote is typed text or a path on the Base that the Commander enters. The Remote neither uploads files nor browses the folders of the Base.
14. A start from the Remote passes the same checks as a start at the Base, and a refusal names its reason.
15. Every open view, at the Base and on every Remote, follows the same live state; a change made in one appears in the others without a reload.
16. An action that is no longer possible is refused with a message that says why.
17. When the Base cannot be reached, the Remote says so, tries again by itself and shows no state from before.
18. When the connection returns, the Remote shows the current state without a reload.
19. The Remote can be added to the home screen of a phone and then opens full screen.
20. The Remote does not show actions that only make sense at the Base, such as opening a file in an editor.
21. From any device other than the Base, only the Remote and the actions it offers can be reached. The full view, the editors of Units, Assemblies and Project Profiles, Export and Import cannot be opened, and their actions cannot be performed.
22. The system accepts requests only from its own pages.
23. The README describes how to publish the Remote inside a private network, how to take it back, and how to add it to a phone.

The Mission screen:

24. The header of the Mission screen shows the title, the state, the position of the current Slot among all Slots, the cost so far, and a menu holding Stop and Dismiss.
25. Below the header a signal card appears for a Human Checkpoint, Needs Attention, Stopped (with its reason and Resume) and Waiting for usage (with the time the Mission goes on). It names the Slot concerned. A running Mission has no signal card.
26. A Completed Mission shows a result card in the place of the signal: the link to the Pull Request where there is one, and the way into the final report.
27. The Assembly is shown as one vertical list: the Core first, then every Slot in order with its state. A done Slot takes one line, the current Slot is unfolded, later Slots are dimmed. There is no horizontal scrolling and no separate progress block.
28. The unfolded current Slot shows what it does right now with the elapsed time, a warning after a long silence, its Attempt when it is not the first, the round and the limit of its Loop, its Sub-pilots and its Side Slots with their states.
29. A Slot shows its Attempt count when above one, that it was passed by, its Loop round, and that it is an Exit Point. A Slot the work came back to shows from which Slot it came back.
30. Nothing is entered on the Mission screen itself; every answer and note is given in a panel.
31. Tapping the Core, a Slot, a Sub-pilot, a Side Slot or the signal opens its panel. Tapping the signal opens the panel of the Slot concerned at the place where the Commander acts.
32. On a phone a panel covers the whole screen and is left with "back"; it never opens by itself.
33. The panel of a Slot shows its transcript in the same sections per execution as the Base, the current one open, and follows the end of the transcript until the Commander scrolls up; one action returns to following.
34. When a Slot is at a Human Checkpoint, the question is the last item of its transcript and the answer is given at the bottom of the screen. Several questions are shown one at a time, each with its options, their descriptions and a field for an own answer; the answers are sent together, and only when every question has one.
35. When a Mission is in Needs Attention, the panel of the Slot concerned ends with the cause, the Core's explanation and the failed Checks; the optional note and Retry are at the bottom of the screen.
36. The panel of the Core shows the state of the Mission, the Core's explanation, the result and the final report, the Slots with their Attempts, Loops and cost, and the Side Slots with their status, note and cost.
37. The panel of a Sub-pilot shows the transcript of that agent. The panel of a Side Slot shows its status, its note and its transcript, with Stop while it runs and Run again when it failed or was interrupted.
38. Stop asks for confirmation as at the Base; Resume, Dismiss and the actions on a Side Slot do not.
39. On a wide screen the list and the panel stand side by side and the panel is always open; until the Commander selects something else it follows the current Slot.
40. The Missions screen shows the cost of each Mission.
41. The Remote lets the Commander write to a Slot in the same two cases as the Base and no others: the answer to a Human Checkpoint and the note of a Retry.

### Non-functional

1. Security: the system is reachable only from the Base itself and from inside the Commander's private network, never from the public internet. It has no login.
2. Security: publishing the Remote can never publish the full view, whatever command the Commander uses.
3. Platforms: the Remote works in the current Safari on iOS and Chrome on Android, and in the current desktop browsers.
4. Layout: every action of the Remote can be done on a phone held upright, with one hand, without sideways scrolling; on a laptop the Remote uses the width.
5. Weight: the Remote does not load the Universe and does not need 3D graphics in the browser.
6. Freshness: a change of a Mission reaches an open Remote as fast as it reaches the Base.
7. Compatibility: the full view at the Base keeps its behaviour and its way of starting a Mission.

## Constraints

- One Commander. Every device that opens a Remote is theirs and has the same rights; there are no other people and no read-only mode.
- A Remote keeps no state of its own; the Base is the only place where state lives.
- Two systems are never joined: configuration still moves between machines only as an Export, and an Export never holds Missions.
- The system is not tied to one network product; the Commander's private network today is Tailscale.
- A Remote works only while the Base is awake and the system runs on it.
- The earlier statements "single user, local only" of the POC and Missions UI SPECs now read: single user, reachable from the Base and, as a Remote, from the Commander's private network.

## Out of Scope

- Notifications of any kind (the first candidate for the next piece of work; see Further Notes).
- Keeping the transcript over a restart of the Base.
- Keeping the Base awake; the Commander looks after power and sleep.
- Editing Units, Assemblies and Project Profiles, Export and Import from another device.
- Uploading Task documents from a Remote and browsing the folders of the Base.
- A login, accounts, and any access without the private network; with it, the Commander's work laptop looking into the home Base.
- The Universe and the clock on a Remote.
- A history of dismissed Missions on a Remote.
- Writing to a Pilot while it works; the system has no such ability at the Base either.
- The time each Slot took; the system does not keep it today.
- A name for a system and switching between several Bases.

## Open Questions

None.

## Further Notes

- Notifications were discussed and left out on purpose. The Commander is not sure they are needed once a Remote exists, and thinks of one channel serving several of their projects, as a piece of work of its own. A ready-made message service was considered and not taken for now: the title of a Mission and the text of a question would leave the private network. The states that would notify are a Human Checkpoint, Needs Attention, Completed and a Mission interrupted by a restart.
- The Remote is the third view of a Mission after the clock and the Universe, and is expected to draw the same picture model.
