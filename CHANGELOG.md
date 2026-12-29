## [0.1.0]

### Added

- Overrideable `binho.oh-my-roam.config` thing seeded at Global (off by default) and overrideable per Project or Session, with a native settings form.
- Five configurable specialist lanes (`explorer`, `librarian`, `oracle`, `designer`, `fixer`) supporting primary model and thinking level via `ModelPicker`, up to 5 fallback models, tool allowlists, and role prompts.
- Orchestrator prompt builder with `contractPreset` (`standard`, `review-heavy`, `delegate-only`), `allowReadCommands`, and `extraRules`.
- `beforeTool` watchdog with `instruct`, `guard`, and `block` enforcement levels, read-only shell command classification, and `pinned` vs. `flexible` model policy enforcement on `pi__subagents__tools__spawn` matched by lane-prefix subagent names.
- Code Mode lane resolver tools: `binho__oh_my_roam__config__lanes` and `binho__oh_my_roam__config__resolve`.
- Composer footer toggle with enforcement badge and status popover that toggles orchestrator mode on/off for the current session, creating a session override when inherited.
