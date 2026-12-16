# A Side Slot may ask an earlier Pilot, ask the Commander, and be switched off for one Mission

Status: accepted (2026-12-09); specified in ~/Projects/Docs/suptron/specs/side-slot-questions/SPEC.md, implemented in the runtime (`runner/side-slots.ts`, `runner/slot-questions.ts`, `runner/session-turns.ts`, `Runner.askSlot`), the server (`PUT /api/missions/:id/side-slots/:name/switch`) and the Mission page, the Remote and the Assembly editor

Side Slots carry the work that follows a Mission's result: a note about what was done, an update of a Project's knowledge. Three things stood in its way. What a Project's knowledge is missing is known best by the Pilot that did the work, in a session a Side Slot could not reach. Knowledge that every later Mission reads must not be written unseen, and a Side Slot could not ask the Commander. And every Side Slot ran in every Mission, wanted or not.

We decided three things, each optional, so that an Assembly that uses none of them runs as before.

**Slot Questions.** A Side Slot lists questions, each for a named Slot of the ordered list: its own Slot or an earlier one, with a persistent Memory Mode. When the Side Slot's turn comes, plain code puts each question, in order, to that Slot's Pilot as one more turn in the Engine session the Slot has kept, with the system's own sentence that the work is over and the Pilot is to answer only and change nothing. The answers go into the Side Slot's prompt, each under the name of the Slot that gave it. The Core takes no part. One question without an answer (the Slot keeps no session, the session is gone, the Engine failed or the usage limit refused) and the Side Slot ends `skipped` with the reason, without its own Pilot ever being started; nothing asks again by itself. A question costs the Side Slot, never the asked Slot, whose record, output and counts stay as they were.

**Asking the Commander.** A Side Slot flagged "may ask the Commander" in the Assembly may ask as a flagged Slot does. The flag is the Side Slot's own: it never takes its Unit's. Its question is held by the Side Slot, not by the Mission: the Mission's state does not change, the chain of that Side Slot's Slot waits, the ordered list goes on. The Commander answers on the Mission page or from a Remote, through the same answer as a Slot's question. A Mission whose Exit Condition holds stays Running until the asking Side Slot has ended. A Stop of the Side Slot withdraws the question; after a restart the Side Slot is interrupted, as a running one is.

**A switch per Mission.** The Commander switches a Side Slot off, and on again, on the Mission page whenever it does not run. Switched off when its turn comes, it ends `skipped` without starting or asking anything. The switch belongs to the Mission, is kept over a Stop and a Resume, and Run again of a switched-off Side Slot switches it on.

## Considered Options

- **A question written in advance, put by plain code to the kept session (chosen).** The question is the Commander's text, the same in every Mission; the Pilot answers when the whole Task is behind it, and the answer stays out of the output other Slots read.
- **A standing instruction to keep a list in every report.** Distracts the working Pilot during the work and puts the list in front of every Slot that reads its output. Rejected.
- **A question the Side Slot's Pilot writes itself.** Its quality would depend on the model of the Side Slot, and a follow-up question would need a conversation between two Pilots. Rejected.
- **A new Engine session for the answer, forked from the kept one.** Leaves the working Pilot's memory untouched, but adds a session for every question and an Engine feature the runtime does not use yet. Rejected while answering in the kept session works.
- **Running a Slot Question and an Attempt of the same Slot at once.** Two turns at once in one session spoil the working Pilot's memory silently. Rejected: a queue of turns per Slot makes each wait for the other.
- **A second Core call to write the skipped Side Slots into the report.** Costs a call where nothing is to be judged. Rejected: plain code adds a part to the report.

## Consequences

- The ordered list may wait for an answer turn: an Attempt of a Slot whose Pilot is answering a Slot Question starts when the answer is given.
- The asked session keeps the question and its answer. A Slot Question to a Slot inside a Loop is asked every time the Side Slot starts, and the Slot remembers it when it runs again; whether that is wanted is the Assembly author's decision.
- The answering Pilot is held by the Laws as in its Attempts; that it changes nothing rests on the system's sentence only.
- The report of a Mission is the Core's text and, after it, a part plain code adds for the Side Slots that had not ended when the Core wrote it: how each of them ended, and why when it was not done.
- A Mission may be Running and still wait for the Commander: the lists show it under "Needs you" by the Side Slots that ask.
- Checked on the real Engine before building: a kept session can be continued while another session of the same Mission is open, a resumed turn is charged on its own, and a session that is gone is reported as lost without a result.
