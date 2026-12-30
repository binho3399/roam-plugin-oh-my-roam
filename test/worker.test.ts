// Worker facet tests for Oh My Roam: disabled/enabled tool & prompt exposure and beforeTool main-vs-subagent guarding.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	type JsonValue,
	type KindName,
	type ThingId,
	Workspace,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	builtInPlugin,
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import {
	type ConversationId,
	fauxAssistantMessage,
	fauxText,
	fauxToolCall,
	type HookApi,
	ROOT_CONVERSATION_ID,
	type ToolHookCall,
	type ToolHooks,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import { HeldThings, type SessionSettings, ThingHarnessParts } from "@earendil-works/pi-roam/v1/worker/harness";
import { OhMyRoamConfigKind } from "../contract.ts";
import { getBeforeToolAuditStats, resetBeforeToolAuditStats, shouldEnforceForConversation } from "../worker.ts";
import { type StagedPlugin, stagePlugin } from "./stage-plugin.ts";

const SUBAGENT_CONVERSATION_ID = 2 as ConversationId;

let staged: StagedPlugin;
let t: TestServer;
let h: TestHarness;
before(() => {
	staged = stagePlugin();
});
after(() => {
	staged?.cleanup();
});
beforeEach(async () => {
	t = await testServer({ plugins: [staged.dir, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [staged.dir] }, context);
});
afterEach(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

async function makeConfig(input: JsonValue): Promise<ThingId> {
	const principal = await owner(t, context);
	const thing = await t.host.root(
		async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: h.workspace });
			const made = await here.makeThing!({ kind: OhMyRoamConfigKind.name, name: "Oh My Roam", input }, ctx);
			return made.thing;
		},
		context,
		{ principal },
	);
	await h.held(thing, () => true, context);
	return thing;
}

async function currentPart() {
	const harness = await h.harness(context);
	await harness.ready(context);
	const parts = await h.host.registry(ThingHarnessParts, context);
	const held = await h.host.registry(HeldThings, context);
	const entry = parts.value.get(OhMyRoamConfigKind.name)?.value;
	assert.ok(entry?.part, "OhMyRoamConfigKind worker harness part should be registered");
	const holding = held.value;
	assert.ok(holding, "worker should hold workspace things");
	assert.ok(harness.objects, "open harness should have session objects");
	const things = holding.things.get(OhMyRoamConfigKind.name) ?? [];
	return entry.part(things, harness.objects);
}

it("exposes no tools, prompt, or hooks when enabled is false", async () => {
	const part = await currentPart();
	assert.deepEqual(
		(part.tools ?? []).map((tool) => tool.name),
		[],
	);
	assert.deepEqual(part.prompt ?? [], []);
	assert.deepEqual(part.hooks ?? [], []);

	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code:
						"return { " +
						'lanes: "binho__oh_my_roam__config__lanes" in tools, ' +
						'resolve: "binho__oh_my_roam__config__resolve" in tools };',
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Checked.")]),
	]);
	assert.equal((await h.ask("Check Oh My Roam when disabled.", context)).status, "done");
	const raw = h.results()[0]!.text;
	const parsed = JSON.parse(raw.slice(raw.indexOf("{")));
	assert.deepEqual(parsed, { lanes: false, resolve: false });
	assert.equal(h.sections().has("oh_my_roam"), false);
});

it("registers lanes and resolve tools with full agentTool names and resolves lane configs when enabled is true", async () => {
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	await makeConfig({
		enabled: true,
		modelPolicy: "pinned",
		lanes: {
			fixer: { model: primary, fallbacks: [fallback], tools: [] },
		},
	});

	const part = await currentPart();
	assert.deepEqual((part.tools ?? []).map((tool) => tool.name).toSorted(), [
		"binho__oh_my_roam__config__lanes",
		"binho__oh_my_roam__config__resolve",
	]);

	h.respond([
		fauxAssistantMessage(
			[
				fauxToolCall("codemode", {
					code:
						"const all = await tools.binho__oh_my_roam__config__lanes({}); " +
						'const fixer = await tools.binho__oh_my_roam__config__resolve({ lane: "fixer" }); ' +
						'const explorer = await tools.binho__oh_my_roam__config__resolve({ lane: "explorer" }); ' +
						"return { all, fixer, explorer };",
				}),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage([fauxText("Resolved.")]),
	]);
	assert.equal((await h.ask("Resolve Oh My Roam lanes.", context)).status, "done");
	const raw = h.results()[0]!.text;
	const parsed = JSON.parse(raw.slice(raw.indexOf("{")));
	assert.equal(parsed.all.modelPolicy, "pinned");
	assert.equal(parsed.all.lanes.length, 5);
	assert.equal(parsed.fixer.lane, "fixer");
	assert.deepEqual(parsed.fixer.model, primary);
	assert.deepEqual(parsed.fixer.fallbacks, [fallback]);
	assert.equal(parsed.fixer.tools, null);
	assert.equal(parsed.fixer.modelPolicy, "pinned");
	assert.equal(parsed.explorer.lane, "explorer");
	assert.deepEqual(parsed.explorer.tools, ["read", "bash"]);
	assert.match(h.sections().get("oh_my_roam") ?? "", /OH MY ROAM[\s\S]*claude-sonnet-4/);
});

async function beforeToolInvoker() {
	const part = await currentPart();
	const toolHook = (part.hooks ?? []).find((entry) => entry.task === ToolTask.definition.name);
	assert.ok(toolHook, "ToolTask beforeTool hook should be registered when enabled");
	const beforeTool = (toolHook.handlers as Partial<ToolHooks>).beforeTool;
	assert.ok(beforeTool, "beforeTool handler should be defined");
	return (convId: ConversationId, name: string, args: Record<string, unknown>) =>
		beforeTool(
			{ type: "toolCall", id: "call-1", name, arguments: args } as ToolHookCall,
			{ conversationId: convId } as HookApi,
			context,
		);
}

it("blocks direct write, edit, and mutating bash on main conversation but allows them on subagent conversations", async () => {
	await makeConfig({
		enabled: true,
		enforcement: "guard",
		contractPreset: "standard",
		allowReadCommands: true,
	});

	const invoke = await beforeToolInvoker();

	// Main conversation: write, edit, and mutating bash are blocked; read-only bash is allowed
	const writeBlocked = await invoke(ROOT_CONVERSATION_ID, "write", { path: "a.ts", content: "x" });
	assert.match(writeBlocked?.block ?? "", /direct write is blocked/);
	const editBlocked = await invoke(ROOT_CONVERSATION_ID, "edit", { path: "a.ts", edits: [] });
	assert.match(editBlocked?.block ?? "", /direct edit is blocked/);
	const bashBlocked = await invoke(ROOT_CONVERSATION_ID, "bash", { command: "npm test" });
	assert.match(bashBlocked?.block ?? "", /direct bash command is blocked/);
	const readOnlyBash = await invoke(ROOT_CONVERSATION_ID, "bash", { command: "git status" });
	assert.equal(readOnlyBash, undefined);

	// Subagent conversation: write, edit, and mutating bash are NOT blocked
	assert.equal(await invoke(SUBAGENT_CONVERSATION_ID, "write", { path: "a.ts", content: "x" }), undefined);
	assert.equal(await invoke(SUBAGENT_CONVERSATION_ID, "edit", { path: "a.ts", edits: [] }), undefined);
	assert.equal(await invoke(SUBAGENT_CONVERSATION_ID, "bash", { command: "npm test" }), undefined);
});

it("blocks pi__subagents__tools__spawn in pinned mode when model is not in the lane primary or fallback list", async () => {
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	const unlisted = { provider: "prov-1" as ProviderId, model: "gpt-5" as ModelId, thinking: "medium" as const };
	await makeConfig({
		enabled: true,
		modelPolicy: "pinned",
		lanes: {
			fixer: { model: primary, fallbacks: [fallback] },
		},
	});

	const invoke = await beforeToolInvoker();
	const blocked = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__spawn", {
		name: "fixer-1",
		model: unlisted,
	});
	assert.match(blocked?.block ?? "", /only permits its configured primary\/fallback models/);

	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__spawn", { name: "fixer-1", model: primary }),
		undefined,
	);
	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__spawn", { name: "fixer-1", model: fallback }),
		undefined,
	);
});

it("blocks pi__subagents__tools__update in pinned mode for unlisted model and allows valid or omitted model", async () => {
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	const unlisted = { provider: "prov-1" as ProviderId, model: "gpt-5" as ModelId, thinking: "medium" as const };
	await makeConfig({
		enabled: true,
		modelPolicy: "pinned",
		lanes: {
			fixer: { model: primary, fallbacks: [fallback] },
		},
	});

	const invoke = await beforeToolInvoker();
	const blocked = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", {
		name: "fixer-1",
		model: unlisted,
	});
	assert.match(blocked?.block ?? "", /only permits its configured primary\/fallback models/);

	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", { name: "fixer-1", model: primary }),
		undefined,
	);
	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", { name: "fixer-1", model: fallback }),
		undefined,
	);
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", { name: "fixer-1" }), undefined);

	// P0.2: missing/empty or non-lane-prefixed name with model (object or null) is blocked in pinned mode
	const missingName = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", {
		subagent: "2",
		model: unlisted,
	});
	assert.match(missingName?.block ?? "", /lane prefix/);
	const emptyNameNullModel = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", {
		name: "",
		model: null,
	});
	assert.match(emptyNameNullModel?.block ?? "", /lane prefix/);
	const nonLaneUpdate = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", {
		name: "helper-1",
		model: primary,
	});
	assert.match(nonLaneUpdate?.block ?? "", /lane prefix/);
	const nonLaneSpawn = await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__spawn", {
		name: "my-fixer",
		model: primary,
	});
	assert.match(nonLaneSpawn?.block ?? "", /binho__oh_my_roam__config__resolve/);
	// Lane with null primary model still allows model: null
	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__update", { name: "explorer-1", model: null }),
		undefined,
	);
});

it("blocks direct read on main conversation under block enforcement and delegate-only preset", async () => {
	await makeConfig({
		enabled: true,
		enforcement: "block",
		contractPreset: "delegate-only",
		allowReadCommands: true,
	});

	const invoke = await beforeToolInvoker();
	const readBlocked = await invoke(ROOT_CONVERSATION_ID, "read", { path: "a.ts" });
	assert.match(readBlocked?.block ?? "", /direct file reading is blocked/);

	assert.equal(await invoke(SUBAGENT_CONVERSATION_ID, "read", { path: "a.ts" }), undefined);
});

it("enforces only ROOT_CONVERSATION_ID when SessionSettings is missing or unknown and matches main when known", () => {
	assert.equal(shouldEnforceForConversation(ROOT_CONVERSATION_ID, undefined), true);
	assert.equal(shouldEnforceForConversation(SUBAGENT_CONVERSATION_ID, undefined), false);
	assert.equal(shouldEnforceForConversation(ROOT_CONVERSATION_ID, null), true);
	assert.equal(shouldEnforceForConversation(SUBAGENT_CONVERSATION_ID, null), false);
	assert.equal(shouldEnforceForConversation(ROOT_CONVERSATION_ID, { known: false, ended: true }), true);
	assert.equal(shouldEnforceForConversation(SUBAGENT_CONVERSATION_ID, { known: false, ended: true }), false);

	const knownRoot: SessionSettings = {
		known: true,
		ended: false,
		main: conversationKey(ROOT_CONVERSATION_ID),
		model: null,
		location: null,
		conversations: new Map(),
	};
	assert.equal(shouldEnforceForConversation(ROOT_CONVERSATION_ID, knownRoot), true);
	assert.equal(shouldEnforceForConversation(SUBAGENT_CONVERSATION_ID, knownRoot), false);

	const nonRootMain = 5 as ConversationId;
	const knownNonRoot: SessionSettings = { ...knownRoot, main: conversationKey(nonRootMain) };
	assert.equal(shouldEnforceForConversation(nonRootMain, knownNonRoot), true);
	assert.equal(shouldEnforceForConversation(ROOT_CONVERSATION_ID, knownNonRoot), false);
});

it("allows all direct tools and arbitrary spawn models in instruct and flexible modes", async () => {
	const unlisted = { provider: "prov-1" as ProviderId, model: "gpt-5" as ModelId, thinking: "medium" as const };
	await makeConfig({
		enabled: true,
		enforcement: "instruct",
		modelPolicy: "flexible",
		allowReadCommands: false,
	});

	const invoke = await beforeToolInvoker();
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "write", { path: "a.ts", content: "x" }), undefined);
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "edit", { path: "a.ts", edits: [] }), undefined);
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "bash", { command: "rm -rf /tmp/x" }), undefined);
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "pi__terminals__tools__open", { command: "npm test" }), undefined);
	assert.equal(
		await invoke(ROOT_CONVERSATION_ID, "pi__subagents__tools__spawn", { name: "helper-1", model: unlisted }),
		undefined,
	);
});

it("guards pi__terminals__tools__* on main conversation in guard and block modes", async () => {
	await makeConfig({
		enabled: true,
		enforcement: "guard",
		contractPreset: "standard",
		allowReadCommands: true,
	});

	const invoke = await beforeToolInvoker();
	assert.match(
		(await invoke(ROOT_CONVERSATION_ID, "pi__terminals__tools__open", { command: "npm test" }))?.block ?? "",
		/direct terminal tool/,
	);
	assert.match(
		(await invoke(ROOT_CONVERSATION_ID, "pi__terminals__tools__send", { text: "ls\n" }))?.block ?? "",
		/direct terminal tool/,
	);
	assert.equal(await invoke(ROOT_CONVERSATION_ID, "pi__terminals__tools__list", {}), undefined);
	assert.equal(
		await invoke(SUBAGENT_CONVERSATION_ID, "pi__terminals__tools__open", { command: "npm test" }),
		undefined,
	);
});

it("updates tools, prompt, and hooks on live enabled toggle false -> true -> false", async () => {
	const thing = await makeConfig({ enabled: false });
	const principal = await owner(t, context);

	const setEnabled = async (enabled: boolean) => {
		await t.host.root(
			async (ctx) => {
				const ref = await ctx.get(OhMyRoamConfigKind.contract, { workspace: h.workspace, thing });
				await ref.set!({ enabled }, ctx);
			},
			context,
			{ principal },
		);
		await h.held(thing, (held) => (held.ref as { enabled?: { value: boolean } }).enabled?.value === enabled, context);
	};

	// Initially false
	assert.equal((await currentPart()).tools?.length ?? 0, 0);
	assert.equal((await currentPart()).hooks?.length ?? 0, 0);

	// Toggle -> true
	await setEnabled(true);
	const enabledPart = await currentPart();
	assert.equal((enabledPart.tools ?? []).length, 2);
	assert.equal((enabledPart.hooks ?? []).length, 1);

	// Toggle -> false
	await setEnabled(false);
	const disabledPart = await currentPart();
	assert.equal((disabledPart.tools ?? []).length, 0);
	assert.equal((disabledPart.hooks ?? []).length, 0);
});

it("blocks nested tools.write and mutating tools.bash invoked from codemode via ToolTask.beforeTool", async () => {
	const toolsPluginDir = builtInPlugin("tools");
	const th = await testHarness(t, { plugins: [staged.dir, toolsPluginDir] }, context);
	try {
		const principal = await owner(t, context);
		const { cfgThing, codingThing } = await t.host.root(
			async (ctx) => {
				const here = await ctx.get(Workspace, { workspace: th.workspace });
				const madeCfg = await here.makeThing!(
					{
						kind: OhMyRoamConfigKind.name,
						name: "Oh My Roam",
						input: {
							enabled: true,
							enforcement: "guard",
							contractPreset: "standard",
							allowReadCommands: true,
						},
					},
					ctx,
				);
				const madeCoding = await here.makeThing!(
					{ kind: "pi.tools.coding" as KindName, name: "Coding tools", input: { disabled: [] } },
					ctx,
				);
				return { cfgThing: madeCfg.thing, codingThing: madeCoding.thing };
			},
			context,
			{ principal },
		);
		await th.held(cfgThing, () => true, context);
		await th.held(codingThing, () => true, context);

		th.respond([
			fauxAssistantMessage(
				[
					fauxToolCall("codemode", {
						code:
							"let writeErr = null; let bashErr = null; " +
							'try { await tools.write({ path: "blocked.txt", content: "nope" }); } catch (e) { writeErr = String(e); } ' +
							'try { await tools.bash({ command: "touch blocked.txt" }); } catch (e) { bashErr = String(e); } ' +
							"return { writeErr, bashErr };",
					}),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage([fauxText("Done.")]),
		]);
		assert.equal((await th.ask("Attempt nested write and bash in codemode.", context)).status, "done");
		const raw = th.results()[0]!.text;
		const parsed = JSON.parse(raw.slice(raw.indexOf("{")));
		assert.match(parsed.writeErr ?? "", /direct write is blocked/);
		assert.match(parsed.bashErr ?? "", /direct bash command is blocked/);
	} finally {
		await th.close(context);
	}
});

it("records beforeTool allow and block decisions in audit stats and logs blocks by default", async () => {
	resetBeforeToolAuditStats();
	await makeConfig({
		enabled: true,
		enforcement: "guard",
		contractPreset: "standard",
		allowReadCommands: true,
	});

	const parseAuditLogs = (lines: string[]) =>
		lines
			.map((line) => {
				try {
					return JSON.parse(line) as Record<string, unknown>;
				} catch {
					return null;
				}
			})
			.filter((entry): entry is Record<string, unknown> => entry !== null && entry.plugin === "binho.oh-my-roam");

	const logged: string[] = [];
	const origInfo = console.info;
	const origEnv = process.env.OH_MY_ROAM_AUDIT_LOG;
	delete process.env.OH_MY_ROAM_AUDIT_LOG;
	console.info = (...args: unknown[]) => {
		logged.push(args.map(String).join(" "));
	};
	try {
		const invoke = await beforeToolInvoker();
		await invoke(ROOT_CONVERSATION_ID, "write", { path: "a.ts", content: "x" });
		await invoke(ROOT_CONVERSATION_ID, "bash", { command: "git status" });
		await invoke(SUBAGENT_CONVERSATION_ID, "write", { path: "b.ts", content: "y" });

		const stats = getBeforeToolAuditStats();
		assert.equal(stats.blocked, 1);
		assert.equal(stats.allowed, 1);
		assert.deepEqual(stats.byTool.write, { allowed: 0, blocked: 1 });
		assert.deepEqual(stats.byTool.bash, { allowed: 1, blocked: 0 });

		const defaultLogs = parseAuditLogs(logged);
		assert.equal(defaultLogs.length, 1);
		assert.equal(defaultLogs[0]?.decision, "block");
		assert.equal(defaultLogs[0]?.tool, "write");

		// Opt-in verbose audit logging emits allow events too
		logged.length = 0;
		process.env.OH_MY_ROAM_AUDIT_LOG = "all";
		await invoke(ROOT_CONVERSATION_ID, "bash", { command: "git status" });
		const allLogs = parseAuditLogs(logged);
		assert.equal(allLogs.length, 1);
		assert.equal(allLogs[0]?.decision, "allow");
		assert.equal(allLogs[0]?.tool, "bash");
	} finally {
		console.info = origInfo;
		if (origEnv === undefined) {
			delete process.env.OH_MY_ROAM_AUDIT_LOG;
		} else {
			process.env.OH_MY_ROAM_AUDIT_LOG = origEnv;
		}
	}
});
