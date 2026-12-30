# Oh My Roam

Pi Roam native orchestrator mode with per-lane model & fallback configuration, Code Mode lane resolver tools, `beforeTool` watchdog, and composer toggle.

## Features

- **Overrideable config (`binho.oh-my-roam.config`)**: seeded at Global (off by default), overrideable per Project or Session.
- **5 Specialist Lanes (`explorer`, `librarian`, `oracle`, `designer`, `fixer`)**: configure primary model & thinking via native `ModelPicker`, up to 5 fallback models, default tool allowlist, and role prompt.
- **Model policy**: `pinned` (enforces configured lane primary/fallback models on both `pi__subagents__tools__spawn` and `pi__subagents__tools__update` when changing models, and requires a lane-prefixed subagent name, blocking missing or non-lane-prefixed names) or `flexible`. Lanes are matched by the lane-prefix subagent naming convention (e.g., `explorer-1`, `fixer-1`, `oracle-review`, or exact lane name / `lane_` / `lane ` prefix).
- **Enforcement levels**: `instruct`, `guard` (blocks direct `write`, `edit`, mutating `bash`, and non-read-only `pi__terminals__tools__*` tools on main, while allowing read-only terminal inspection when `allowReadCommands` is enabled and preset is not `delegate-only`), and `block` (strict, also guarding non-read-only `pi__terminals__tools__*` tools and blocking `read` in `delegate-only`).
- **Contract presets (`contractPreset`)**: `standard` (delegate implementation and run `@oracle` verification when inconclusive), `review-heavy` (require an independent `@oracle` verification subagent before reporting done), and `delegate-only` (delegate discovery, reading, implementation, and verification to subagents).
- **Shell inspection (`allowReadCommands`)**: allows read-only shell commands (e.g., `ls`, `rg`, `git status`, `git diff`, `git log`) on the main agent in `guard`/`block` modes unless `contractPreset` is `delegate-only` (enabled by default).
- **Custom rules (`extraRules`)**: optional project- or session-specific rules appended to the orchestrator prompt (up to 2,000 characters).
- **Code Mode tools**: `binho__oh_my_roam__config__lanes` and `binho__oh_my_roam__config__resolve`.
- **Audit logging**: `beforeTool` emits structured JSON audit logs with running allow/block totals on blocked calls by default (set `OH_MY_ROAM_AUDIT_LOG=all` to also log allowed calls).
- **Composer toggle**: icon-only footer button (with enforcement mode in its hover tooltip when enabled) and status popover showing status, policy settings, configured lanes, and a quick **Open settings** action; toggles orchestrator mode on/off for the current session, creating a session-level override when inherited or when no parent config is visible.

## Install

Install on a running Pi Roam instance via the CLI:

```bash
pi-roam plugin install git:github.com/binho3399/roam-plugin-oh-my-roam
```

To pin a specific release tag:

```bash
pi-roam plugin install git:github.com/binho3399/roam-plugin-oh-my-roam@v0.1.0
```

You can also install it from Pi Roam's **Plugins** page using **Add plugin** with `git:github.com/binho3399/roam-plugin-oh-my-roam` (or the repository URL).

## Develop

Requires Node.js `>=26.15.1`.

```bash
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

## License

MIT
