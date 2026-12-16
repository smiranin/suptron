# @suptron/engine-claude

`ClaudeEngine` implements the runtime's `Engine` port on `@anthropic-ai/claude-agent-sdk`. It is the only package that imports the SDK.

- Pilots run with the `claude_code` system-prompt preset, `acceptEdits` plus a `canUseTool` callback that allows every tool and routes `AskUserQuestion` to the Commander (the SDK skips the callback in `bypassPermissions`), and the Laws enforced twice: a `PreToolUse` hook (`src/hooks.ts`) and `git`/`gh` shims prepended to `PATH` (`src/shim.ts`, bundled from `src/shim-main.ts` with esbuild into a temp directory once per process).
- The Core runs with `Read`, `Glob` and `Grep` only and with `outputFormat: json_schema` when a schema is given.
- `AskUserQuestion` is answered through `canUseTool`: the handle emits a `question` event whose `respond()` / `dismiss()` settle the permission.
- Every Pilot gets a paragraph appended to its system prompt (`AUTONOMY_PROMPT`) saying that it works on its own: Claude Code loads the repository's CLAUDE.md, whose conventions on code apply, while whatever in it asks to present options or to wait for an approval does not, because nobody reads a Pilot's output while it works.
- Every Pilot gets a paragraph appended to its system prompt (`SLOT_END_PROMPT`) saying that a reply without a tool call ends the Slot and kills background work, and `canUseTool` refuses an `Agent` call with `run_in_background: true` (`toolRefusal()`): the runtime cannot wait for work a Pilot detached.
- A Pilot that may ask the Commander gets a paragraph appended to its system prompt (`COMMANDER_CHANNEL_PROMPT`, built by `systemText()`) naming `AskUserQuestion`, its limits (four questions per call, options with the recommended answer first, a free answer possible) and the rule that questions in the output reach nobody. Units say "ask the Commander"; the engine says how.
- Cost: the SDK's `result` reports the session's running total (`total_cost_usd`, `modelUsage`), not the cost of the call that just ended. `SessionCostLedger` (`src/session-costs.ts`) keeps the last total per session and the `result` event carries the difference, so a persistent session (the Core makes a dozen calls per Mission) is charged once. Given `sessionCostsPath` (the server passes `missions/session-costs.json`), the totals are kept in that file, so a Mission resumed after a restart is not charged the running totals of its sessions again; a session nobody called for 30 days is forgotten.
- Sessions: the handle emits `session` with the session id as soon as the query starts (the SDK's `init` message), so an interrupted turn can be continued with `resumeSessionId`. Verified 2026-11-13: a session is resumed by a new process (`resume` keeps the session id), and `resume` with an unknown id ends with `No conversation found with session ID`, which the handle reports as an `error` with `sessionLost: true`.
- Usage limit: a `rate_limit_event` with status `rejected` and a `resetsAt` (seconds since the epoch) becomes a `usage_limit` event with the reset time. Known from the SDK's types and from `allowed` events only: a refusal could not be provoked, so what the SDK sends after it is unknown and the runtime ignores the rest of that turn.

- Account usage: `readAccountUsage()` asks the SDK's experimental control call `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true })` in a silent query of its own, with no model turn (a second call in one query repeats the first answer, so every reading starts a new query). `accountUsageOf()` (`src/account-usage.ts`) reads the answer from `unknown`: `rate_limits.five_hour` is the current Usage Window and `rate_limits.seven_day` the weekly one. Two fields it reads are not in the SDK's types: `utilization_precise` (the percent with a decimal) and `seven_day_breakdown.as_of` (the time the numbers were counted at). The fallbacks: without `utilization_precise` the declared whole `utilization` is taken and the reading says so; an account without rate limits (an API key) is `no_windows`; a missing call, a timeout of 15 seconds, an error or an answer without readable windows is `unknown` with a reason. The call never rejects. Verified 2026-12-10 against SDK 0.3.307 on an account of type `team`.

## Authentication

The SDK reads the Commander's environment untouched: `ANTHROPIC_API_KEY`, or the Bedrock / Vertex / Foundry variables. Nothing is stored. `GET /api/health` reports `healthCheck()`, which runs a one-turn query.

## Tests

`pnpm vitest run --project engine-claude` runs the unit tests (event mapping, hook decisions, shims against a temporary repository). They need `git` on `PATH` but no credentials.

The live smoke test is skipped unless `SUPTRON_LIVE=1`:

```sh
SUPTRON_LIVE=1 pnpm vitest run --project engine-claude
```

It runs a real Pilot in a temporary directory, expects a file to be created, a `git push --force` to be denied by the Laws, and a result with a cost. It also checks `healthCheck()` and `listModels()`, and that `readAccountUsage()` answers one of its three kinds.
