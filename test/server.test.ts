// Server & policy tests for Oh My Roam.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_OH_MY_ROAM, OhMyRoamConfigKind } from "../contract.ts";
import { ohMyRoamPlugin } from "../plugin.ts";
import {
	buildOhMyRoamPrompt,
	isDirectWorkBlocked,
	isReadOnlyShellCommand,
	isSpawnModelBlocked,
	resolveLaneConfig,
} from "../policy.ts";
import ohMyRoamServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof OhMyRoamConfigKind>;
beforeEach(async () => {
	k = await kindServer({ name: ohMyRoamPlugin.name, root: ROOT, server: ohMyRoamServer }, OhMyRoamConfigKind, context);
});
afterEach(() => k.close());

it("stores and updates Oh My Roam config and per-lane models/fallbacks", async () => {
	const ws = await k.workspace(uuidv7() as SessionId);
	const ann = await k.person("Ann", ws);
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	const cfg = await k.thingIn(ws, "Oh My Roam", {
		enabled: true,
		enforcement: "block",
		contractPreset: "review-heavy",
		lanes: { fixer: { model: primary, fallbacks: [fallback] } },
	});
	await k.role(ws, cfg, { kind: "person", person: ann.person }, "editor");
	await k.holding(ann, ws, cfg, async (ref, ctx) => {
		await until(ref.enabled!, (v) => v === true, within("enabled", ctx));
		await until(
			ref.lanes!,
			(l) => l.fixer.model?.model === "claude-sonnet-4" && l.fixer.fallbacks.length === 1,
			within("fixer lane", ctx),
		);
		await ref.set!({ modelPolicy: "flexible", lanes: { oracle: { model: primary } } }, ctx);
		await until(ref.modelPolicy!, (v) => v === "flexible", within("modelPolicy", ctx));
		await until(
			ref.lanes!,
			(l) => l.oracle.model?.model === "claude-sonnet-4" && l.fixer.model?.model === "claude-sonnet-4",
			within("merged lanes", ctx),
		);
	});
});

it("classifies read-only vs mutating shell commands accurately", () => {
	// Baseline read-only & mutating commands
	assert.equal(isReadOnlyShellCommand("git status && rg foo src 2>/dev/null"), true);
	assert.equal(isReadOnlyShellCommand("env ls -la"), true);
	assert.equal(isReadOnlyShellCommand("PATH=/tmp env ls"), false);
	assert.equal(isReadOnlyShellCommand("cat <<EOF\nhello\nEOF"), false);
	assert.equal(isReadOnlyShellCommand("echo hi > file.txt"), false);
	assert.equal(isReadOnlyShellCommand("rg --pre=cat foo"), false);
	assert.equal(isReadOnlyShellCommand("find . -name *.ts -delete"), false);

	// git diff/log/show --output and --output=
	assert.equal(isReadOnlyShellCommand("git diff HEAD"), true);
	assert.equal(isReadOnlyShellCommand("git diff --output /tmp/out.patch"), false);
	assert.equal(isReadOnlyShellCommand("git diff --output=/tmp/out.patch"), false);
	assert.equal(isReadOnlyShellCommand("git log --output /tmp/log.txt"), false);
	assert.equal(isReadOnlyShellCommand("git log --output=/tmp/log.txt"), false);
	assert.equal(isReadOnlyShellCommand("git show --output /tmp/show.txt HEAD"), false);
	assert.equal(isReadOnlyShellCommand("git show --output=/tmp/show.txt HEAD"), false);

	// git branch listing flags vs branch creation/mutation
	assert.equal(isReadOnlyShellCommand("git branch"), true);
	assert.equal(isReadOnlyShellCommand("git branch -a"), true);
	assert.equal(isReadOnlyShellCommand("git branch --show-current"), true);
	assert.equal(isReadOnlyShellCommand("git branch -vv --sort=-committerdate"), true);
	assert.equal(isReadOnlyShellCommand("git branch --list 'feat/*'"), true);
	assert.equal(isReadOnlyShellCommand("git branch new-branch"), false);
	assert.equal(isReadOnlyShellCommand("git branch -d old-branch"), false);

	// git grep -O / --open-files-in-pager
	assert.equal(isReadOnlyShellCommand("git grep foo"), true);
	assert.equal(isReadOnlyShellCommand("git grep -O vim foo"), false);
	assert.equal(isReadOnlyShellCommand("git grep --open-files-in-pager=vim foo"), false);

	// git -c config override
	assert.equal(isReadOnlyShellCommand("git -c core.pager=cat status"), false);
	assert.equal(isReadOnlyShellCommand("git -C /tmp status"), true);

	// sed read-only vs -i, -f, w, e
	assert.equal(isReadOnlyShellCommand("sed -n '1,10p' file.txt"), true);
	assert.equal(isReadOnlyShellCommand("sed 's/foo/bar/g' file.txt"), true);
	assert.equal(isReadOnlyShellCommand("sed -i 's/foo/bar/g' file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sed -f script.sed file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sed '1w out.txt' file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sed 's/foo/bar/w out.txt' file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sed '1e id' file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sed 's/foo/id/e' file.txt"), false);

	// sort read-only vs -o / --output
	assert.equal(isReadOnlyShellCommand("sort -u file.txt"), true);
	assert.equal(isReadOnlyShellCommand("sort -o out.txt file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sort -uo out.txt file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sort --output out.txt file.txt"), false);
	assert.equal(isReadOnlyShellCommand("sort --output=out.txt file.txt"), false);

	// env -u / -C and harmless env assignments vs dangerous PATH override
	assert.equal(isReadOnlyShellCommand("env -u FOO ls"), true);
	assert.equal(isReadOnlyShellCommand("env -C /tmp ls"), true);
	assert.equal(isReadOnlyShellCommand("env FOO=1 ls"), true);
	assert.equal(isReadOnlyShellCommand("env PATH=/tmp ls"), false);

	// GIT_* env execution vectors
	assert.equal(isReadOnlyShellCommand('GIT_EXTERNAL_DIFF="sh -c id" git diff'), false);
	assert.equal(isReadOnlyShellCommand('GIT_PAGER="sh -c id" git log'), false);
	assert.equal(isReadOnlyShellCommand('GIT_EDITOR="sh -c id" git status'), false);

	// Quote-aware patterns containing > or |
	assert.equal(isReadOnlyShellCommand('rg "a > b" src'), true);
	assert.equal(isReadOnlyShellCommand('rg "foo|bar" src'), true);

	// Leading input redirection on read-only command vs unsafe '<' forms
	assert.equal(isReadOnlyShellCommand("< file.txt cat"), true);
	assert.equal(isReadOnlyShellCommand("cat <(id)"), false);
	assert.equal(isReadOnlyShellCommand("cat <> file.txt"), false);
	assert.equal(isReadOnlyShellCommand("cat <&3"), false);
	assert.equal(isReadOnlyShellCommand("cat <"), false);
	assert.equal(isReadOnlyShellCommand('cat < "$(id)"'), false);
});

it("blocks direct work according to enforcement, preset, and allowReadCommands", () => {
	assert.ok(
		isDirectWorkBlocked(
			"write",
			{ path: "a.ts" },
			{ enforcement: "guard", contractPreset: "standard", allowReadCommands: true },
		),
	);
	assert.equal(
		isDirectWorkBlocked(
			"bash",
			{ command: "git diff" },
			{ enforcement: "guard", contractPreset: "standard", allowReadCommands: true },
		),
		undefined,
	);
	assert.ok(
		isDirectWorkBlocked(
			"bash",
			{ command: "git status" },
			{ enforcement: "guard", contractPreset: "standard", allowReadCommands: false },
		),
	);
	assert.ok(
		isDirectWorkBlocked(
			"bash",
			{ command: "git status" },
			{ enforcement: "guard", contractPreset: "delegate-only", allowReadCommands: true },
		),
	);
	assert.ok(
		isDirectWorkBlocked(
			"bash",
			{ command: "git status" },
			{ enforcement: "block", contractPreset: "delegate-only", allowReadCommands: true },
		),
	);
	assert.ok(
		isDirectWorkBlocked(
			"read",
			{ path: "a.ts" },
			{ enforcement: "block", contractPreset: "delegate-only", allowReadCommands: true },
		),
	);
});

it("enforces spawn model policies across pinned, flexible, fallback-only, and non-lane names", () => {
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	const other = { provider: "prov-1" as ProviderId, model: "gpt-5" as ModelId, thinking: "medium" as const };
	const cfg = {
		...DEFAULT_OH_MY_ROAM,
		enabled: true,
		lanes: {
			...DEFAULT_OH_MY_ROAM.lanes,
			fixer: { ...DEFAULT_OH_MY_ROAM.lanes.fixer, model: primary, fallbacks: [fallback] },
			oracle: { ...DEFAULT_OH_MY_ROAM.lanes.oracle, model: null, fallbacks: [fallback] },
		},
	};

	// Pinned lane with primary + fallback
	assert.equal(isSpawnModelBlocked({ name: "fixer-1", model: primary }, cfg), undefined);
	assert.equal(isSpawnModelBlocked({ name: "fixer-1", model: fallback }, cfg), undefined);
	assert.ok(isSpawnModelBlocked({ name: "fixer-1", model: other }, cfg));
	assert.ok(isSpawnModelBlocked({ name: "fixer-1" }, cfg));

	// Pinned lane with no model and no fallbacks
	assert.equal(isSpawnModelBlocked({ name: "explorer-1" }, cfg), undefined);

	// Pinned lane with model: null + fallbacks allows inherit and listed fallback, blocks unlisted
	assert.equal(isSpawnModelBlocked({ name: "oracle-1" }, cfg), undefined);
	assert.equal(isSpawnModelBlocked({ name: "oracle-1", model: fallback }, cfg), undefined);
	assert.ok(isSpawnModelBlocked({ name: "oracle-1", model: other }, cfg));

	// Pinned mode allows non-lane-prefixed spawn names
	assert.equal(isSpawnModelBlocked({ name: "worker-1" }, cfg), undefined);
	assert.equal(isSpawnModelBlocked({ name: "worker-1", model: other }, cfg), undefined);

	// Flexible model policy allows any model
	const flexibleCfg = { ...cfg, modelPolicy: "flexible" as const };
	assert.equal(isSpawnModelBlocked({ name: "fixer-1", model: other }, flexibleCfg), undefined);
	assert.equal(isSpawnModelBlocked({ name: "fixer-1" }, flexibleCfg), undefined);

	assert.equal(resolveLaneConfig("fixer", cfg).tools, null);
	assert.match(buildOhMyRoamPrompt(cfg), /OH MY ROAM[\s\S]*claude-sonnet-4/);
});

it("blocks malformed model values in pinned mode without throwing", () => {
	const primary = { provider: "prov-1" as ProviderId, model: "claude-sonnet-4" as ModelId, thinking: "high" as const };
	const fallback = { provider: "prov-1" as ProviderId, model: "claude-haiku-4" as ModelId, thinking: "low" as const };
	const cfg = {
		...DEFAULT_OH_MY_ROAM,
		enabled: true,
		modelPolicy: "pinned" as const,
		lanes: {
			...DEFAULT_OH_MY_ROAM.lanes,
			fixer: { ...DEFAULT_OH_MY_ROAM.lanes.fixer, model: primary, fallbacks: [fallback] },
		},
	};

	const malformedValues: unknown[] = [
		"claude-sonnet-4",
		42,
		["prov-1", "claude-sonnet-4"],
		{ provider: 123, model: "claude-sonnet-4", thinking: "high" },
		{ provider: "prov-1", model: null, thinking: "high" },
		{ provider: "prov-1", model: "claude-sonnet-4", thinking: 1 },
		{},
	];

	for (const model of malformedValues) {
		const reason = isSpawnModelBlocked({ name: "fixer-1", model }, cfg);
		assert.equal(typeof reason, "string");
		assert.ok(reason && reason.length > 0);
	}
});

it("builds consistent orchestrator prompts for review-heavy, delegate-only, and block + allowReadCommands", () => {
	const reviewHeavy = buildOhMyRoamPrompt({
		...DEFAULT_OH_MY_ROAM,
		enabled: true,
		contractPreset: "review-heavy",
	});
	assert.match(reviewHeavy, /Preset: review-heavy/);
	assert.match(reviewHeavy, /independent @oracle verification subagent/);

	const delegateOnly = buildOhMyRoamPrompt({
		...DEFAULT_OH_MY_ROAM,
		enabled: true,
		contractPreset: "delegate-only",
		allowReadCommands: true,
	});
	assert.match(delegateOnly, /Preset: delegate-only/);
	assert.match(delegateOnly, /Shell commands are disallowed on the main agent/);

	const blockWithRead = buildOhMyRoamPrompt({
		...DEFAULT_OH_MY_ROAM,
		enabled: true,
		enforcement: "block",
		contractPreset: "standard",
		allowReadCommands: true,
	});
	assert.match(blockWithRead, /Enforcement: block/);
	assert.match(blockWithRead, /only read-only shell inspection is allowed/);
	assert.match(blockWithRead, /Read-only shell inspection/);
	assert.doesNotMatch(blockWithRead, /Every deliverable and command must go to subagents/);
	assert.doesNotMatch(blockWithRead, /Shell commands are disallowed on the main agent/);
});
