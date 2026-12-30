// Oh My Roam worker facet: injects orchestrator prompt, provides lane resolver tools in Code Mode,
// and enforces direct-work and pinned-model guards via beforeTool on the main conversation.
import { agentTool, arr, contribute, defineFacet, nul, obj, str, union, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId, ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	hook,
	type PromptSection,
	ROOT_CONVERSATION_ID,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	answered,
	defineTool,
	SessionSettings,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import {
	LANE_IDS,
	LaneId,
	ModelChoiceOrNull,
	ModelPolicy,
	OhMyRoamConfigKind,
	type OhMyRoamValue,
} from "./contract.ts";
import { ohMyRoamPlugin } from "./plugin.ts";
import { buildOhMyRoamPrompt, isDirectWorkBlocked, isSpawnModelBlocked, resolveLaneConfig } from "./policy.ts";

export type BeforeToolAuditStats = {
	allowed: number;
	blocked: number;
	byTool: Record<string, { allowed: number; blocked: number }>;
};

const AUDIT_STATS_KEY = Symbol.for("binho.oh-my-roam.beforeToolAudit");

function getAuditStore(): BeforeToolAuditStats {
	const g = globalThis as Record<symbol, BeforeToolAuditStats | undefined>;
	let store = g[AUDIT_STATS_KEY];
	if (store === undefined) {
		store = { allowed: 0, blocked: 0, byTool: {} };
		g[AUDIT_STATS_KEY] = store;
	}
	return store;
}

/** Returns a snapshot of `beforeTool` allow/block counts recorded by this worker. */
export function getBeforeToolAuditStats(): BeforeToolAuditStats {
	const store = getAuditStore();
	const byTool: Record<string, { allowed: number; blocked: number }> = {};
	for (const [tool, counts] of Object.entries(store.byTool)) {
		byTool[tool] = { ...counts };
	}
	return {
		allowed: store.allowed,
		blocked: store.blocked,
		byTool,
	};
}

/** Resets in-memory `beforeTool` audit counters (intended for tests). */
export function resetBeforeToolAuditStats(): void {
	const store = getAuditStore();
	store.allowed = 0;
	store.blocked = 0;
	store.byTool = {};
}

function recordBeforeToolAudit(
	decision: "allow" | "block",
	toolName: string,
	convId: ConversationId,
	reason?: string,
): void {
	const store = getAuditStore();
	const key = decision === "block" ? "blocked" : "allowed";
	store[key] += 1;
	const entry = store.byTool[toolName] ?? { allowed: 0, blocked: 0 };
	entry[key] += 1;
	store.byTool[toolName] = entry;
	if (decision === "block" || process.env.OH_MY_ROAM_AUDIT_LOG === "all") {
		console.info(
			JSON.stringify({
				plugin: "binho.oh-my-roam",
				event: "beforeTool",
				decision,
				tool: toolName,
				conversationId: convId,
				...(reason !== undefined ? { reason } : {}),
			}),
		);
	}
}

/**
 * Returns true when guard enforcement should apply to `target`.
 * Uses `current.main` once `SessionSettings` is known; before settings load,
 * falls back to `ROOT_CONVERSATION_ID` so the main conversation remains guarded
 * without falsely blocking subagents that call tools early at startup.
 */
export function shouldEnforceForConversation(
	target: ConversationId,
	current: SessionSettings | undefined | null,
): boolean {
	if (current?.known) {
		return target === conversationId(current.main);
	}
	return target === ROOT_CONVERSATION_ID;
}

const ResolvedLaneSchema = obj({
	lane: LaneId,
	model: ModelChoiceOrNull,
	fallbacks: arr(ModelChoice),
	tools: union([arr(str()), nul()]),
	prompt: str(),
	modelPolicy: ModelPolicy,
});

export default defineFacet((host) => {
	contribute(host, ohMyRoamPlugin.id("orchestrator"), (self) => {
		const settings = self.registry(SessionSettings);
		thingHarness(self, OhMyRoamConfigKind, (things) => {
			const nearest = things.at(-1);
			const read = nearest === undefined ? undefined : withTicks(nearest.ref, "read");
			if (nearest === undefined || read === undefined) return {};
			const currentConfig = (): OhMyRoamValue => ({
				enabled: read.enabled.value,
				enforcement: read.enforcement.value,
				contractPreset: read.contractPreset.value,
				modelPolicy: read.modelPolicy.value,
				allowReadCommands: read.allowReadCommands.value,
				extraRules: read.extraRules.value,
				lanes: read.lanes.value,
			});
			const again = againWhen([read.enabled], (v) => v);
			if (!read.enabled.value) {
				return { again };
			}
			const lanesTool = defineTool({
				name: agentTool(OhMyRoamConfigKind.name, "lanes"),
				description:
					"Lists all Oh My Roam lanes with their configured primary model, fallback chain, tool allowlist, and role prompt.",
				scope: "main",
				parameters: obj({}),
				structuredOutputSchema: obj({ modelPolicy: ModelPolicy, lanes: arr(ResolvedLaneSchema) }),
				replay: "safe",
				execute: async () => {
					const cfg = currentConfig();
					return answered({
						modelPolicy: cfg.modelPolicy,
						lanes: LANE_IDS.map((lane) => resolveLaneConfig(lane, cfg)),
					});
				},
			});
			const resolveTool = defineTool({
				name: agentTool(OhMyRoamConfigKind.name, "resolve"),
				description:
					"Resolves one Oh My Roam lane (explorer, librarian, oracle, designer, fixer) into exact model, fallbacks, tools, and role prompt for pi__subagents__tools__spawn.",
				scope: "main",
				parameters: obj({ lane: LaneId }),
				structuredOutputSchema: ResolvedLaneSchema,
				replay: "safe",
				execute: async ({ lane }) => answered(resolveLaneConfig(lane, currentConfig())),
			});
			const prompt: PromptSection = {
				key: "oh_my_roam",
				render: () => {
					const cfg = currentConfig();
					return cfg.enabled ? buildOhMyRoamPrompt(cfg) : undefined;
				},
			};
			const hooks = [
				hook(ToolTask, {
					beforeTool: async (call, api) => {
						const cfg = currentConfig();
						if (!cfg.enabled) return undefined;
						if (!shouldEnforceForConversation(api.conversationId, settings.value)) return undefined;
						const args = (call.arguments ?? {}) as Record<string, unknown>;
						const directBlock = isDirectWorkBlocked(call.name, args, cfg);
						if (directBlock !== undefined) {
							recordBeforeToolAudit("block", call.name, api.conversationId, directBlock);
							return { block: directBlock };
						}
						if (call.name === "pi__subagents__tools__spawn") {
							const spawnBlock = isSpawnModelBlocked(args, cfg);
							if (spawnBlock !== undefined) {
								recordBeforeToolAudit("block", call.name, api.conversationId, spawnBlock);
								return { block: spawnBlock };
							}
						}
						if (
							call.name === "pi__subagents__tools__update" &&
							cfg.modelPolicy === "pinned" &&
							"model" in args &&
							args.model !== undefined
						) {
							const updateBlock = isSpawnModelBlocked(args, cfg);
							if (updateBlock !== undefined) {
								recordBeforeToolAudit("block", call.name, api.conversationId, updateBlock);
								return { block: updateBlock };
							}
						}
						recordBeforeToolAudit("allow", call.name, api.conversationId);
						return undefined;
					},
				}),
			];
			return {
				description:
					"Oh My Roam: resolve configured specialist lanes (model, fallbacks, tools, prompt) for subagent delegation.",
				tools: [lanesTool, resolveTool],
				prompt: [prompt],
				hooks,
				again,
			};
		});
	});
});
