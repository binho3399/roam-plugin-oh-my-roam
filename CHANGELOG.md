## [Unreleased]

### Added

- Structured `beforeTool` audit logging in `audit.ts` (invoked from `worker.ts`) with running allow/block `totals` (logging blocked calls by default, with `OH_MY_ROAM_AUDIT_LOG=all` to also log allowed calls).
- Quick **Open settings** action in the composer status popover.
- Client-side length and count validation with live character counters in `OhMyRoamMake` and `OhMyRoamSettings` matching server contract limits (`extraRules` max 2,000 chars, lane `prompt` max 2,000 chars, lane `tools` max 40 items / 120 chars each).
- Expanded unit, worker, server, and browser component test suites covering shell parsing, terminal tool guards, pinned-model enforcement, `OhMyRoamMake`, fallback CRUD, client validation, and composer popover states.

### Fixed

- Scoped pre-load fail-closed guard enforcement in `worker.ts` to `ROOT_CONVERSATION_ID` before `SessionSettings` loads so subagents are not blocked at startup.
- Expanded read-only shell classification in `shell-policy.ts` (re-exported from `policy.ts`) (`echo`, `printf`, `date`, `lsof`, `jq`, `diff`, `nl`, `true`, `git tag -l/--list`, `git stash list`, `git remote -v/--verbose`, multiline commands/comments, `/dev/null` redirections), rejected empty commands, and classified `pi__terminals__tools__*` calls.
- Closed pinned-model bypasses in `policy.ts` for subagent updates and non-lane-prefixed subagent names.
- Kept the composer footer toggle icon-only when enabled (enforcement mode shown in the hover tooltip rather than an inline badge).
- Fixed composer popover **Read-only shell** status to show **Allowed** under `instruct` and **Blocked** under `delegate-only` with `guard`/`block`.
- Fixed composer toggle remaining disabled when no parent config is visible (e.g., hidden in a parent workspace) so editors can create a session-level config directly.
- Fixed fallback CRUD race conditions and draft loss in `oh-my-roam-form.tsx` by disabling pickers/buttons while pending, using stable client-side fallback row keys, and preserving unsaved text drafts.

## [0.1.0]

### Added

- Overrideable `binho.oh-my-roam.config` thing seeded at Global (off by default) and overrideable per Project or Session, with a native settings form.
- Five configurable specialist lanes (`explorer`, `librarian`, `oracle`, `designer`, `fixer`) supporting primary model and thinking level via `ModelPicker`, up to 5 fallback models, tool allowlists, and role prompts.
- Orchestrator prompt builder with `contractPreset` (`standard`, `review-heavy`, `delegate-only`), `allowReadCommands`, and `extraRules`.
- `beforeTool` watchdog with `instruct`, `guard`, and `block` enforcement levels, read-only shell command classification, and `pinned` vs. `flexible` model policy enforcement on `pi__subagents__tools__spawn` matched by lane-prefix subagent names.
- Code Mode lane resolver tools: `binho__oh_my_roam__config__lanes` and `binho__oh_my_roam__config__resolve`.
- Composer footer toggle with enforcement badge and status popover that toggles orchestrator mode on/off for the current session, creating a session override when inherited.
