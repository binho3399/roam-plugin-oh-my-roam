// Component tests for Oh My Roam settings and composer footer toggle.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { PluginName, SessionId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ModelId, ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import {
	type Destination,
	type MakeState,
	Settings,
	type Target,
	ViewHostProvider,
} from "@earendil-works/pi-roam/v1/web";
import { fireEvent, waitFor } from "@testing-library/dom";
import { OhMyRoamConfigKind, type OhMyRoamPatch } from "../contract.ts";
import { OhMyRoamMake } from "../oh-my-roam-form.tsx";
import { OhMyRoamFooter } from "../oh-my-roam-toggle.tsx";

const TEST_BY = { kind: "plugin", plugin: "pi.testing" as PluginName } as const;

function isButtonDisabled(btn: HTMLButtonElement): boolean {
	return btn.disabled || btn.getAttribute("aria-disabled") === "true" || btn.hasAttribute("data-disabled");
}

async function selectModelThinkingLevel(
	page: Awaited<ReturnType<typeof componentPage>>,
	trigger: HTMLElement,
	level: string,
): Promise<void> {
	await page.user.click(trigger);
	const option = await waitFor(() => {
		const el = document.querySelector(`[data-providers-level="${level}"]`);
		assert.ok(el instanceof HTMLElement);
		return el;
	});
	await page.user.click(option);
}

function hasConfigSetCall(
	page: Awaited<ReturnType<typeof componentPage>>,
	predicate: (patch: OhMyRoamPatch | undefined) => boolean,
): boolean {
	return page.calls.log.some(
		(call) =>
			call.contract === OhMyRoamConfigKind.contract.name &&
			call.method === "set" &&
			predicate(call.args[0] as OhMyRoamPatch | undefined),
	);
}

it("toggles enabled and edits extraRules and a lane in OhMyRoamSettings", async () => {
	const page = await componentPage();
	const config = await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: { enabled: false },
	});

	page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: config }} />);
	await page.loaded();

	const enabledSwitch = await page.screen.findByRole("switch", { name: /Enable Oh My Roam/ });
	assert.equal(enabledSwitch.getAttribute("aria-checked"), "false");
	await page.user.click(enabledSwitch);
	await waitFor(() => assert.equal(enabledSwitch.getAttribute("aria-checked"), "true"));

	const extraRulesRow = await page.screen.findByRole("button", { name: "No additional rules" });
	await page.user.click(extraRulesRow);
	const rulesArea = await page.screen.findByPlaceholderText(/Extra project-specific delegation rules/);
	await page.user.type(rulesArea, "Always run oracle before merge.");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await page.screen.findByText("Saved");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await page.screen.findByText("Always run oracle before merge.");

	const fixerRow = await page.screen.findByRole("button", { name: /Fixer/ });
	await page.user.click(fixerRow);
	const toolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	await page.user.type(toolsInput, "read, edit");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Save" }) === null));
	assert.equal(toolsInput.value, "read, edit");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.ok(page.screen.queryByLabelText(/Default tools/) === null));

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const reopenedToolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	assert.equal(reopenedToolsInput.value, "read, edit");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.ok(page.screen.queryByLabelText(/Default tools/) === null));
});

it("displays current status in OhMyRoamFooter and toggles to create a session override", async () => {
	const page = await componentPage();
	await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: {
			enabled: false,
			enforcement: "guard",
			contractPreset: "standard",
			modelPolicy: "pinned",
			allowReadCommands: false,
			extraRules: "Always verify.",
		},
	});
	const session = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;

	page.render(<OhMyRoamFooter focus={() => {}} insert={() => {}} where={{ workspace: session, session }} />);
	await page.loaded();

	const trigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(trigger.getAttribute("data-enabled"), "false");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam");

	await page.user.click(trigger);
	await page.screen.findByText("Off");
	await page.screen.findByText("Guard");
	await page.screen.findByText("Standard");
	await page.screen.findByText("Pinned");
	await page.screen.findByText("Blocked");
	await page.screen.findByText("Set");
	await page.screen.findByText(/Inherited from above/);

	await page.user.click(await page.screen.findByRole("button", { name: "Turn on for this session" }));
	await page.screen.findByText("On");
	await page.screen.findByText("Blocked");
	await page.screen.findByText("Set");
	await page.screen.findByRole("button", { name: "Turn off for this session" });
	assert.equal(trigger.getAttribute("data-enabled"), "true");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam (Guard)");
	await waitFor(() => assert.ok(page.screen.queryByText(/Inherited from above/) === null));

	const inSession = await page.things.placesIn(session);
	assert.ok(inSession.some((row) => row.kind === OhMyRoamConfigKind.name));
});

it("disables the OhMyRoamFooter toggle button when the viewer has read-only access", async () => {
	const page = await componentPage({ as: "viewer" });
	const session = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Read-only Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;
	await page.things.make({
		kind: OhMyRoamConfigKind.name,
		workspace: session,
		name: "Oh My Roam",
		input: { enabled: true },
		by: TEST_BY,
	});

	page.render(<OhMyRoamFooter focus={() => {}} insert={() => {}} where={{ workspace: session, session }} />);
	await page.loaded();

	const trigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(trigger.getAttribute("data-enabled"), "true");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam (Guard)");

	await page.user.click(trigger);
	await page.screen.findByText("On");
	const toggleButton = (await page.screen.findByRole("button", {
		name: "Turn off for this session",
	})) as HTMLButtonElement;
	assert.equal(isButtonDisabled(toggleButton), true);
});

it("disables the OhMyRoamFooter toggle button for an inherited config when the viewer has read-only access", async () => {
	const page = await componentPage({ as: "viewer" });
	await page.things.make({
		kind: OhMyRoamConfigKind.name,
		workspace: page.team,
		name: "Oh My Roam",
		input: { enabled: true },
		by: TEST_BY,
	});
	const session = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Read-only Inherited Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;

	page.render(<OhMyRoamFooter focus={() => {}} insert={() => {}} where={{ workspace: session, session }} />);
	await page.loaded();

	const trigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(trigger.getAttribute("data-enabled"), "true");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam (Guard)");

	await page.user.click(trigger);
	await page.screen.findByText("On");
	await page.screen.findByText(/Inherited from above/);
	const toggleButton = (await page.screen.findByRole("button", {
		name: "Turn off for this session",
	})) as HTMLButtonElement;
	assert.equal(isButtonDisabled(toggleButton), true);
});

it("supports OhMyRoamMake flow and validates extraRules length", async () => {
	const page = await componentPage();
	let latest: MakeState<OhMyRoamPatch> | undefined;

	page.render(
		<OhMyRoamMake
			blocked={false}
			workspace={page.team}
			onState={(state) => {
				latest = state;
			}}
		/>,
	);
	await page.loaded();

	const enabledCheckbox = await page.screen.findByRole("checkbox", { name: /Enable Oh My Roam/ });
	await page.user.click(enabledCheckbox);

	const rulesArea = (await page.screen.findByPlaceholderText(
		/Extra project-specific delegation rules/,
	)) as HTMLTextAreaElement;
	assert.equal(rulesArea.maxLength, 2000);
	await page.user.type(rulesArea, "Keep diffs minimal.");

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const toolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	await page.user.type(toolsInput, "read, edit");
	const promptArea = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	assert.equal(promptArea.maxLength, 2000);
	await page.user.clear(promptArea);
	await page.user.type(promptArea, "Fix carefully.");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await waitFor(() => assert.ok(page.screen.queryByRole("button", { name: "Save" }) === null));
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));

	await waitFor(() => {
		assert.equal(latest?.kind, "ready");
		if (latest?.kind !== "ready") return;
		assert.equal(latest.input.enabled, true);
		assert.equal(latest.input.extraRules, "Keep diffs minimal.");
		assert.deepEqual(latest.input.lanes?.fixer?.tools, ["read", "edit"]);
		assert.equal(latest.input.lanes?.fixer?.prompt, "Fix carefully.");
	});

	// Edit Explorer lane without blurring/saving, close, and reopen to verify unsaved draft preservation
	await page.user.click(await page.screen.findByRole("button", { name: /Explorer/ }));
	const explorerTools = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	const explorerPrompt = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	fireEvent.change(explorerTools, { target: { value: "read, grep" } });
	fireEvent.change(explorerPrompt, { target: { value: "Unsaved explorer draft." } });
	fireEvent.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(page.screen.queryByLabelText(/Role prompt/), null));
	assert.equal(latest?.kind, "ready");
	if (latest?.kind === "ready") {
		assert.notEqual(latest.input.lanes?.explorer?.prompt, "Unsaved explorer draft.");
	}

	await page.user.click(await page.screen.findByRole("button", { name: /Explorer/ }));
	const reopenedExplorerTools = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	const reopenedExplorerPrompt = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	assert.equal(reopenedExplorerTools.value, "read, grep");
	assert.equal(reopenedExplorerPrompt.value, "Unsaved explorer draft.");
	// Invalid unsaved lane draft blocks Make submit state and surfaces error when sheet closes until fixed
	const invalidTools = Array.from({ length: 41 }, (_, i) => `tool_${i}`).join(", ");
	fireEvent.change(reopenedExplorerTools, { target: { value: invalidTools } });
	await waitFor(() => {
		assert.equal(latest?.kind, "missing");
	});
	fireEvent.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(page.screen.queryByLabelText(/Role prompt/), null));
	await page.screen.findByText("At most 40 tools are allowed per lane.");
	await page.user.click(await page.screen.findByRole("button", { name: /Explorer/ }));
	const fixExplorerTools = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	fireEvent.change(fixExplorerTools, { target: { value: "read, grep" } });
	await waitFor(() => {
		assert.equal(latest?.kind, "ready");
	});
	fireEvent.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(page.screen.queryByLabelText(/Role prompt/), null));
	assert.equal(page.screen.queryByText("At most 40 tools are allowed per lane."), null);

	page.render(
		<OhMyRoamMake
			key="over-limit"
			blocked={false}
			workspace={page.team}
			prefill={{ extraRules: "x".repeat(2001) }}
			onState={(state) => {
				latest = state;
			}}
		/>,
	);
	await page.screen.findByText("Additional rules must be 2,000 characters or fewer.");
	await waitFor(() => {
		assert.equal(latest?.kind, "missing");
	});
});

it("handles fallback CRUD, disables controls while pending, and preserves drafts", async () => {
	const page = await componentPage();
	const primaryModel: ModelChoice = {
		provider: "01900000-0000-7000-8000-000000000001" as ProviderId,
		model: "gpt-4o" as ModelId,
		thinking: "medium",
	};
	const fallbackModel: ModelChoice = {
		provider: "01900000-0000-7000-8000-000000000001" as ProviderId,
		model: "gpt-4o-mini" as ModelId,
		thinking: "medium",
	};
	const config = await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: {
			enabled: true,
			lanes: {
				fixer: {
					model: primaryModel,
					fallbacks: [fallbackModel],
					tools: ["read"],
					prompt: "Initial prompt.",
				},
			},
		},
	});

	page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: config }} />);
	await page.loaded();

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	await page.screen.findByText("Fallback models (1/5)");

	const toolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	await page.user.type(toolsInput, ", edit");
	const promptArea = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	await page.user.type(promptArea, " Unsaved note.");

	const heldAdd = page.calls.hold(OhMyRoamConfigKind.contract, "set");
	const addButton = (await page.screen.findByRole("button", { name: "Add fallback" })) as HTMLButtonElement;
	await page.user.click(addButton);
	await heldAdd.made;

	await waitFor(() => {
		assert.equal(isButtonDisabled(addButton), true);
		const removeButtons = page.screen.getAllByRole("button", { name: "Remove" }) as HTMLButtonElement[];
		assert.ok(removeButtons.length === 1);
		assert.equal(isButtonDisabled(removeButtons[0]!), true);
	});

	heldAdd.release();
	await page.screen.findByText("Fallback models (2/5)");

	assert.equal(toolsInput.value, "read, edit");
	assert.equal(promptArea.value, "Initial prompt. Unsaved note.");

	const rowsBefore = Array.from(document.querySelectorAll("[data-fallback-row]")).map((el) =>
		el.getAttribute("data-fallback-row"),
	);
	assert.equal(rowsBefore.length, 2);
	const secondRowKey = rowsBefore[1];

	const removeButtons = page.screen.getAllByRole("button", { name: "Remove" });
	await page.user.click(removeButtons[0]!);
	await page.screen.findByText("Fallback models (1/5)");

	const rowsAfter = Array.from(document.querySelectorAll("[data-fallback-row]")).map((el) =>
		el.getAttribute("data-fallback-row"),
	);
	assert.deepEqual(rowsAfter, [secondRowKey]);
	assert.equal(toolsInput.value, "read, edit");
	assert.equal(promptArea.value, "Initial prompt. Unsaved note.");
});

it("validates lane tools count and length limits in OhMyRoamSettings", async () => {
	const page = await componentPage();
	const config = await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: { enabled: true },
	});

	page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: config }} />);
	await page.loaded();

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const toolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;

	const tooManyTools = Array.from({ length: 41 }, (_, i) => `tool_${i}`).join(", ");
	fireEvent.change(toolsInput, { target: { value: tooManyTools } });
	await page.screen.findByText("At most 40 tools are allowed per lane.");
	const saveButton = (await page.screen.findByRole("button", { name: "Save" })) as HTMLButtonElement;
	assert.equal(isButtonDisabled(saveButton), true);

	fireEvent.change(toolsInput, { target: { value: "a".repeat(121) } });
	await page.screen.findByText("Each tool name must be 120 characters or fewer.");
	assert.equal(isButtonDisabled(saveButton), true);

	fireEvent.change(toolsInput, { target: { value: "read, edit" } });
	await waitFor(() => {
		assert.equal(page.screen.queryByText("Each tool name must be 120 characters or fewer."), null);
		assert.equal(saveButton.disabled, false);
	});
});

it("shows accurate Read-only shell status under delegate-only and instruct in OhMyRoamFooter", async () => {
	const page = await componentPage();
	const delegateSession = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Delegate-only Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;
	await page.things.make({
		kind: OhMyRoamConfigKind.name,
		workspace: delegateSession,
		name: "Oh My Roam",
		input: {
			enabled: true,
			enforcement: "guard",
			contractPreset: "delegate-only",
			allowReadCommands: true,
		},
		by: TEST_BY,
	});

	page.render(
		<OhMyRoamFooter
			key={delegateSession}
			focus={() => {}}
			insert={() => {}}
			where={{ workspace: delegateSession, session: delegateSession }}
		/>,
	);
	await page.loaded();

	const trigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(trigger.getAttribute("data-enabled"), "true");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam (Guard)");
	await page.user.click(trigger);
	await page.screen.findByText("Delegate-only");
	await page.screen.findByText("Blocked");

	const instructSession = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "Instruct Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;
	await page.things.make({
		kind: OhMyRoamConfigKind.name,
		workspace: instructSession,
		name: "Oh My Roam",
		input: {
			enabled: true,
			enforcement: "instruct",
			contractPreset: "delegate-only",
			allowReadCommands: false,
		},
		by: TEST_BY,
	});

	page.render(
		<OhMyRoamFooter
			key={instructSession}
			focus={() => {}}
			insert={() => {}}
			where={{ workspace: instructSession, session: instructSession }}
		/>,
	);
	await page.loaded();

	const instructTrigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(instructTrigger.getAttribute("data-enabled"), "true");
	assert.equal(instructTrigger.textContent, "");
	assert.equal(instructTrigger.getAttribute("title"), "Oh My Roam (Instruct)");
	await page.user.click(instructTrigger);
	await page.screen.findByText("Allowed");
});

it("allows toggling on when no config is visible and opens settings when a config exists", async () => {
	const page = await componentPage();
	const globalRows = await page.things.placesIn(page.pi);
	const seeded = globalRows.find((row) => row.kind === OhMyRoamConfigKind.name);
	assert.ok(seeded !== undefined);
	await page.things.setSwitch({
		workspace: page.team,
		item: { kind: "thing", thing: seeded.thing },
		shown: false,
	});
	const session = (await page.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: page.team,
		name: "No-config Session",
		input: { shared: true },
		by: TEST_BY,
	})) as SessionId;
	const opened: Array<{ target: Target; to?: Destination }> = [];

	page.render(
		<ViewHostProvider
			value={{
				open: (target, to) => {
					opened.push({ target, to });
				},
			}}
		>
			<OhMyRoamFooter focus={() => {}} insert={() => {}} where={{ workspace: session, session }} />
		</ViewHostProvider>,
	);
	await page.loaded();

	const trigger = await page.screen.findByRole("button", { name: "Oh My Roam" });
	assert.equal(trigger.getAttribute("data-enabled"), "false");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam");

	await page.user.click(trigger);
	await page.screen.findByText("Off");
	await page.screen.findByText(/No active config here/);
	assert.equal(page.screen.queryByRole("button", { name: "Open settings" }), null);

	const turnOnButton = (await page.screen.findByRole("button", {
		name: "Turn on for this session",
	})) as HTMLButtonElement;
	await waitFor(() => assert.equal(turnOnButton.disabled, false));
	await page.user.click(turnOnButton);

	await page.screen.findByText("On");
	await page.screen.findByRole("button", { name: "Turn off for this session" });
	assert.equal(trigger.getAttribute("data-enabled"), "true");
	assert.equal(trigger.textContent, "");
	assert.equal(trigger.getAttribute("title"), "Oh My Roam (Guard)");

	const openSettingsButton = await page.screen.findByRole("button", { name: "Open settings" });
	await page.user.click(openSettingsButton);

	await waitFor(() => {
		assert.equal(opened.length, 1);
		assert.equal(opened[0]!.target.kind, "thing");
		assert.equal(opened[0]!.target.workspace, session);
		assert.deepEqual(opened[0]!.to, { kind: "settings" });
	});
});

it("preserves unsaved drafts in ExtraRulesSheet and LaneSheet across close and reopen", async () => {
	const page = await componentPage();
	const config = await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: {
			enabled: true,
			extraRules: "Saved rule.",
			lanes: {
				fixer: { tools: ["read"], prompt: "Saved prompt." },
			},
		},
	});

	page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: config }} />);
	await page.loaded();

	// Edit extraRules without saving, close, and reopen
	await page.user.click(await page.screen.findByRole("button", { name: "Saved rule." }));
	const rulesArea = (await page.screen.findByPlaceholderText(
		/Extra project-specific delegation rules/,
	)) as HTMLTextAreaElement;
	await page.user.type(rulesArea, " Draft suffix.");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() =>
		assert.equal(page.screen.queryByPlaceholderText(/Extra project-specific delegation rules/), null),
	);

	await page.user.click(await page.screen.findByRole("button", { name: "Saved rule." }));
	const reopenedRules = (await page.screen.findByPlaceholderText(
		/Extra project-specific delegation rules/,
	)) as HTMLTextAreaElement;
	assert.equal(reopenedRules.value, "Saved rule. Draft suffix.");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await page.screen.findByText("Saved");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await page.screen.findByText("Saved rule. Draft suffix.");

	// Edit fixer tools & prompt without saving, close, and reopen
	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const toolsInput = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	await page.user.type(toolsInput, ", edit");
	const promptArea = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	await page.user.type(promptArea, " Draft note.");
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(page.screen.queryByLabelText(/Default tools/), null));

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const reopenedTools = (await page.screen.findByLabelText(/Default tools/)) as HTMLInputElement;
	const reopenedPrompt = (await page.screen.findByLabelText(/Role prompt/)) as HTMLTextAreaElement;
	assert.equal(reopenedTools.value, "read, edit");
	assert.equal(reopenedPrompt.value, "Saved prompt. Draft note.");
	await page.user.click(await page.screen.findByRole("button", { name: "Save" }));
	await waitFor(() => assert.equal(page.screen.queryByRole("button", { name: "Save" }), null));
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
});

it("updates primary and fallback models via ModelPicker in OhMyRoamSettings", async () => {
	const page = await componentPage();
	const provider = "01900000-0000-7000-8000-000000000001" as ProviderId;
	const primaryModel: ModelChoice = {
		provider,
		model: "gpt-4o" as ModelId,
		thinking: "medium",
	};
	const fallbackModel: ModelChoice = {
		provider,
		model: "gpt-4o-mini" as ModelId,
		thinking: "medium",
	};
	const config = await page.make(OhMyRoamConfigKind, {
		name: "Oh My Roam",
		input: {
			enabled: true,
			lanes: {
				fixer: {
					model: primaryModel,
					fallbacks: [fallbackModel],
					tools: ["read"],
					prompt: "Initial prompt.",
				},
			},
		},
	});

	page.render(<Settings target={{ kind: "thing", workspace: page.team, thing: config }} />);
	await page.loaded();

	await page.screen.findByText("gpt-4o (medium) +1");
	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	await page.screen.findByText("Fallback models (1/5)");

	const laneRoot = document.querySelector('[data-lane="fixer"]');
	assert.ok(laneRoot instanceof HTMLElement);
	const getThinkingTriggers = () =>
		Array.from(laneRoot.querySelectorAll("[data-providers-thinking]")) as HTMLElement[];
	assert.equal(getThinkingTriggers().length, 2);

	// Change primary model choice via ModelPicker
	await selectModelThinkingLevel(page, getThinkingTriggers()[0]!, "high");

	await waitFor(() => {
		assert.ok(
			hasConfigSetCall(
				page,
				(patch) =>
					patch?.lanes?.fixer?.model?.model === primaryModel.model &&
					patch?.lanes?.fixer?.model?.thinking === "high",
			),
		);
		const triggers = getThinkingTriggers();
		assert.equal(triggers.length, 2);
		assert.match(triggers[0]!.textContent ?? "", /high/);
	});

	// Change fallback model choice via ModelPicker and verify row ID is preserved
	const fallbackRowIdBefore = laneRoot.querySelector("[data-fallback-row]")?.getAttribute("data-fallback-row");
	assert.ok(fallbackRowIdBefore);
	await selectModelThinkingLevel(page, getThinkingTriggers()[1]!, "low");

	await waitFor(() => {
		assert.ok(
			hasConfigSetCall(page, (patch) => {
				const updated = patch?.lanes?.fixer?.fallbacks?.[0];
				return updated?.model === fallbackModel.model && updated?.thinking === "low";
			}),
		);
		const triggers = getThinkingTriggers();
		assert.equal(triggers.length, 2);
		assert.match(triggers[1]!.textContent ?? "", /low/);
	});
	assert.equal(laneRoot.querySelector("[data-fallback-row]")?.getAttribute("data-fallback-row"), fallbackRowIdBefore);

	// Close and verify summary row and persisted state on reopen
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
	await waitFor(() => assert.equal(document.querySelector('[data-lane="fixer"]'), null));
	await page.screen.findByText("gpt-4o (high) +1");

	await page.user.click(await page.screen.findByRole("button", { name: /Fixer/ }));
	const reopenedLane = document.querySelector('[data-lane="fixer"]');
	assert.ok(reopenedLane instanceof HTMLElement);
	const reopenedTriggers = Array.from(reopenedLane.querySelectorAll("[data-providers-thinking]"));
	assert.equal(reopenedTriggers.length, 2);
	assert.match(reopenedTriggers[0]!.textContent ?? "", /high/);
	assert.match(reopenedTriggers[1]!.textContent ?? "", /low/);
	await page.user.click(await page.screen.findByRole("button", { name: "Close" }));
});
