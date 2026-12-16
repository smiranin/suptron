# Usage is read from the account, not computed from tokens; a Slot shows a Share

Status: accepted (2026-12-10); implemented in the runtime (`usage/`, `domain/usage.ts`, `domain/share.ts`, the events `step.ended`, `mission.working`, `usage.updated`), in the Claude Engine (`readAccountUsage`) and on the pages

A Mission was shown with a price in dollars. For a Commander on a subscription that price is paid by nobody: what a Mission takes away is a part of the account's Usage Windows, the current one and the weekly one, and that is what decides whether the next Mission can run. The price also stood in two places that disagreed, because the Core wrote its own table into the report before its last call was counted.

We decided to show a Mission by its Usage: for each of the two Usage Windows, how many percent of it were filled while the Mission was working. The percent is read from the account through the Engine, at the start of work and after every step, and summed over the stretches in which the Mission works. A Slot, a Side Slot and the Core show a Share of their Mission instead, weighed by the Engine's price for their work. Dollars and token counts are shown nowhere: for an account that has no Usage Windows the Usage is shown as unknown, with that reason, and the Shares stay. The Core no longer writes numbers into the report.

## Considered Options

- **Read the account's own percent (chosen).** It is the number the Commander already knows from the Engine's own usage display, and it stays right when the Engine's provider changes how it counts.
- **Compute percent from tokens with our own formula.** Would count the Mission alone. Rejected: the formula is not published, differs by model and plan, and a number that disagrees with the Engine's own display is worth less than none.
- **Split the measured percent between Missions that run at once.** Looks exact, but cannot take out what the Commander does on the account outside the system. Rejected: the page says how many other Missions ran instead.
- **A measured percent for every Slot.** Side Slots and the Core work beside the Slots, so one piece of work would be counted in several of them. Rejected in favour of the Share.

## Consequences

- A Mission's Usage holds whatever else the account did in that time; the page says so, and names the other Missions that ran.
- A Usage Window that starts again between two readings loses what was spent before it did: such a Usage is marked as "at least". It may pass a hundred percent for a Mission longer than a window.
- The reading rests on a part of the Engine that its maker calls experimental, and its finer number is not declared at all. Without the finer number the Usage is shown in whole percent, marked as approximate; without any reading it is shown as unknown. A Mission never fails, waits or stops because of a reading.
- A reading is up to about a minute old, so the last one of a stretch misses its tail: one more is taken a minute and a half after the stretch ends.
- The price the Engine names for a piece of work is still recorded, and never shown: it is the weight of a Share.
- A Mission that ended before this has no Usage; it shows Shares only.
