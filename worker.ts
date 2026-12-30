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

function recordBeforeToolAudit(
	totals: { allowed: number; blocked: number },
	decision: "allow" | "block",
	toolName: string,
	convId: ConversationId,
	reason?: string,
): void {
	const key = decision === "block" ? "blocked" : "allowed";
	totals[key] += 1;
	if (decision === "block" || process.env.OH_MY_ROAM_AUDIT_LOG === "all") {
		console.info(
			JSON.stringify({
				plugin: "binho.oh-my-roam",
				event: "beforeTool",
				decision,
				tool: toolName,
				conversationId: convId,
				totals: { allowed: totals.allowed, blocked: totals.blocked },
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
		const auditTotals = { allowed: 0, blocked: 0 };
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
						const checkSpawnModel =
							call.name === "pi__subagents__tools__spawn" ||
							(call.name === "pi__subagents__tools__update" &&
								cfg.modelPolicy === "pinned" &&
								"model" in args &&
								args.model !== undefined);
						const block =
							isDirectWorkBlocked(call.name, args, cfg) ??
							(checkSpawnModel ? isSpawnModelBlocked(args, cfg) : undefined);
						if (block !== undefined) {
							recordBeforeToolAudit(auditTotals, "block", call.name, api.conversationId, block);
							return { block };
						}
						recordBeforeToolAudit(auditTotals, "allow", call.name, api.conversationId);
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
