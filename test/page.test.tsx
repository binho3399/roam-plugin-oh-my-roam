// Component tests for Oh My Roam settings and composer footer toggle.
import assert from "node:assert/strict";
import { it } from "node:test";
import type { PluginName, SessionId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { Settings } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { OhMyRoamConfigKind } from "../contract.ts";
import { OhMyRoamFooter } from "../oh-my-roam-toggle.tsx";

const TEST_BY = { kind: "plugin", plugin: "pi.testing" as PluginName } as const;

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

	await page.user.click(trigger);
	await page.screen.findByText("On");
	const toggleButton = (await page.screen.findByRole("button", {
		name: "Turn off for this session",
	})) as HTMLButtonElement;
	assert.equal(
		toggleButton.disabled ||
			toggleButton.getAttribute("aria-disabled") === "true" ||
			toggleButton.hasAttribute("data-disabled"),
		true,
	);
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

	await page.user.click(trigger);
	await page.screen.findByText("On");
	await page.screen.findByText(/Inherited from above/);
	const toggleButton = (await page.screen.findByRole("button", {
		name: "Turn off for this session",
	})) as HTMLButtonElement;
	assert.equal(
		toggleButton.disabled ||
			toggleButton.getAttribute("aria-disabled") === "true" ||
			toggleButton.hasAttribute("data-disabled"),
		true,
	);
});
