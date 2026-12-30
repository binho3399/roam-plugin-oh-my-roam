// Pure policy helpers for Oh My Roam: beforeTool guard, lane resolver, and prompt builder.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ContractPreset,
	type EnforcementLevel,
	LANE_IDS,
	type LaneId,
	type ModelPolicy,
	type OhMyRoamValue,
} from "./contract.ts";
import { isReadOnlyShellCommand } from "./shell-policy.ts";

export { isReadOnlyShellCommand } from "./shell-policy.ts";

const READ_ONLY_TERMINAL_TOOLS = new Set([
	"pi__terminals__tools__list",
	"pi__terminals__tools__read",
	"pi__terminals__tools__capture",
]);

const LANE_PREFIX_LIST = LANE_IDS.map((id) => `${id}-*`).join(", ");

export function isDirectWorkBlocked(
	toolName: string,
	args: Record<string, unknown>,
	config: Pick<OhMyRoamValue, "enforcement" | "contractPreset" | "allowReadCommands">,
): string | undefined {
	if (config.enforcement === "instruct") return undefined;
	if (toolName === "write" || toolName === "edit") {
		return `Oh My Roam (${config.enforcement}): direct ${toolName} is blocked on the main agent. Delegate this change to a subagent via pi__subagents__tools__spawn.`;
	}
	if (toolName === "bash") {
		const cmd = typeof args.command === "string" ? args.command : "";
		const canRead = config.allowReadCommands && config.contractPreset !== "delegate-only";
		if (canRead && isReadOnlyShellCommand(cmd)) return undefined;
		return `Oh My Roam (${config.enforcement}): direct bash command is blocked on the main agent. Delegate execution to a subagent via pi__subagents__tools__spawn.`;
	}
	if (toolName.startsWith("pi__terminals__tools__")) {
		const canRead = config.allowReadCommands && config.contractPreset !== "delegate-only";
		if (canRead && READ_ONLY_TERMINAL_TOOLS.has(toolName)) return undefined;
		return `Oh My Roam (${config.enforcement}): direct terminal tool (${toolName}) is blocked on the main agent. Delegate execution to a subagent via pi__subagents__tools__spawn.`;
	}
	if (config.enforcement === "block" && config.contractPreset === "delegate-only" && toolName === "read") {
		return "Oh My Roam (block / delegate-only): direct file reading is blocked on the main agent. Delegate discovery to a subagent via pi__subagents__tools__spawn.";
	}
	return undefined;
}

export function detectLaneFromSpawnName(name: string): LaneId | undefined {
	const lower = name.trim().toLowerCase();
	for (const lane of LANE_IDS) {
		if (
			lower === lane ||
			lower.startsWith(`${lane}-`) ||
			lower.startsWith(`${lane}_`) ||
			lower.startsWith(`${lane} `)
		) {
			return lane;
		}
	}
	return undefined;
}

function isModelChoice(value: unknown): value is ModelChoice {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.provider === "string" && typeof rec.model === "string" && typeof rec.thinking === "string";
}

function sameModel(a: ModelChoice, b: ModelChoice): boolean {
	return a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
}

export function isSpawnModelBlocked(
	args: Record<string, unknown>,
	config: Pick<OhMyRoamValue, "modelPolicy" | "lanes">,
): string | undefined {
	if (config.modelPolicy !== "pinned") return undefined;
	const rawName = typeof args.name === "string" ? args.name.trim() : "";
	const lane = detectLaneFromSpawnName(rawName);
	if (lane === undefined) {
		return `Oh My Roam (pinned): subagent name "${rawName || "(missing)"}" must use a configured lane prefix (${LANE_PREFIX_LIST}). Call binho__oh_my_roam__config__resolve({ lane }) and pass its model.`;
	}
	const laneCfg = config.lanes[lane];
	const allowed: ModelChoice[] = [...(laneCfg.model !== null ? [laneCfg.model] : []), ...laneCfg.fallbacks];
	if (allowed.length === 0) return undefined;
	const reqModel: unknown = args.model;
	if (reqModel === undefined || reqModel === null) {
		if (laneCfg.model === null) return undefined;
		return `Oh My Roam (pinned): lane "${lane}" requires model ${laneCfg.model.model} (${laneCfg.model.thinking}). Call binho__oh_my_roam__config__resolve({ lane: "${lane}" }) and pass its model.`;
	}
	if (!isModelChoice(reqModel) || !allowed.some((choice) => sameModel(choice, reqModel))) {
		return `Oh My Roam (pinned): lane "${lane}" only permits its configured primary/fallback models (${allowed.map((m) => m.model).join(", ")}).`;
	}
	return undefined;
}

export type ResolvedLane = {
	readonly lane: LaneId;
	readonly model: ModelChoice | null;
	fallbacks: ModelChoice[];
	tools: string[] | null;
	readonly prompt: string;
	readonly modelPolicy: ModelPolicy;
};

export function resolveLaneConfig(lane: LaneId, config: OhMyRoamValue): ResolvedLane {
	const entry = config.lanes[lane];
	return {
		lane,
		model: entry.model,
		fallbacks: [...entry.fallbacks],
		tools: entry.tools.length > 0 ? [...entry.tools] : null,
		prompt: entry.prompt,
		modelPolicy: config.modelPolicy,
	};
}

function formatModelShort(choice: ModelChoice | null): string {
	return choice === null ? "inherit" : `${choice.model} (${choice.thinking})`;
}

export function buildOhMyRoamPrompt(config: OhMyRoamValue): string {
	const canReadShell = config.allowReadCommands && config.contractPreset !== "delegate-only";
	const watching: Record<EnforcementLevel, string> = {
		instruct: "Standing contract only; tool calls are not blocked.",
		guard: "Direct write, edit, mutating bash, and non-read-only terminal calls on the main agent are blocked; delegate them to subagents.",
		block: canReadShell
			? "Strict mode: direct write, edit, mutating bash, and non-read-only terminal calls on the main agent are blocked immediately; only read-only shell and terminal inspection is allowed."
			: "Strict mode: direct work on the main agent is blocked immediately. Every deliverable and command must go to subagents.",
	};
	const presetGuidance: Record<ContractPreset, string> = {
		standard:
			"Delegate implementation and command execution to subagents via pi__subagents__tools__spawn, review their results, and run an @oracle verification subagent when a report is not conclusive.",
		"review-heavy":
			"Delegate every unit of work to a subagent, then spawn an independent @oracle verification subagent to verify tests, diffs, and claims before reporting done.",
		"delegate-only":
			"Delegate discovery, reading, implementation, and verification to subagents. Do not run shell commands or produce deliverables directly on the main agent.",
	};
	const readPolicy = canReadShell
		? "Read-only shell inspection (ls, rg, git status, git diff, git log) is allowed for routing and review."
		: "Shell commands are disallowed on the main agent; delegate inspection to an @explorer subagent.";
	const modelPolicyLine =
		config.modelPolicy === "pinned"
			? "Pinned: call binho__oh_my_roam__config__resolve({ lane }) and pass its model/tools to pi__subagents__tools__spawn (use fallbacks in order on error/rate-limit)."
			: "Flexible: lane models are recommended defaults; you may override when justified.";
	const laneLines = LANE_IDS.map((id) => {
		const lane = config.lanes[id];
		const fb = lane.fallbacks.length > 0 ? ` | fallbacks: ${lane.fallbacks.map((m) => m.model).join(", ")}` : "";
		const toolsText = lane.tools.length > 0 ? lane.tools.join(", ") : "inherit";
		return `- **${id}**: model=${formatModelShort(lane.model)}${fb} | tools=${toolsText}`;
	});
	const lines = [
		"# OH MY ROAM — ORCHESTRATOR MODE IS ON",
		"",
		"You are the **Orchestrator** on the main conversation. Keep planning, coordination, delegation, review, and final reporting here. Send every unit of actual work (code edits, file creation, builds, tests, installs) to specialist subagents via pi__subagents__tools__spawn (name subagents with their lane prefix, e.g. explorer-1, fixer-ui, oracle-review; prefer async/fire-and-forget spawns—omit wait/once and let subagents report back as messages—for long-running or multi-step tasks to avoid codemode script timeouts, reserving wait: true/once: true only for short bounded checks; use schema for structured outputs; run disjoint scopes in parallel).",
		"",
		`- Enforcement: ${config.enforcement} — ${watching[config.enforcement]}`,
		`- Preset: ${config.contractPreset} — ${presetGuidance[config.contractPreset]}`,
		`- Model policy: ${modelPolicyLine}`,
		`- Shell policy: ${readPolicy}`,
		"",
		"## Configured Lanes",
		...laneLines,
		"",
		"Use binho__oh_my_roam__config__lanes({}) or binho__oh_my_roam__config__resolve({ lane }) in Code Mode to fetch exact ModelChoice objects, fallback chains, tool allowlists, and role prompts before spawning.",
	];
	const extra = config.extraRules.trim();
	if (extra.length > 0) {
		lines.push("", "## Project / Session Rules", extra);
	}
	return lines.join("\n");
}
