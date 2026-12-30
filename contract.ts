// Oh My Roam contract: overrideable orchestrator configuration seeded at Global (off by default),
// with per-lane model, fallback chain, tool allowlist, and role prompt settings.
import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { ohMyRoamPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

export const MAX_FALLBACKS = 5;
export const MAX_EXTRA_RULES_LENGTH = 2000;
export const MAX_LANE_PROMPT_LENGTH = 2000;
export const MAX_LANE_TOOLS = 40;
export const MAX_LANE_TOOL_LENGTH = 120;

export const EnforcementLevel = oneOf("instruct", "guard", "block");
export type EnforcementLevel = Static<typeof EnforcementLevel>;

export const ContractPreset = oneOf("standard", "review-heavy", "delegate-only");
export type ContractPreset = Static<typeof ContractPreset>;

export const ModelPolicy = oneOf("pinned", "flexible");
export type ModelPolicy = Static<typeof ModelPolicy>;

export const LANE_IDS = ["explorer", "librarian", "oracle", "designer", "fixer"] as const;
export const LaneId = oneOf("explorer", "librarian", "oracle", "designer", "fixer");
export type LaneId = Static<typeof LaneId>;

export const ModelChoiceOrNull = union([ModelChoice, nul()]);
export type ModelChoiceOrNull = Static<typeof ModelChoiceOrNull>;

export const LaneConfig = obj({
	model: ModelChoiceOrNull,
	fallbacks: arr(ModelChoice, { max: MAX_FALLBACKS }),
	tools: arr(str({ min: 1, max: MAX_LANE_TOOL_LENGTH }), { max: MAX_LANE_TOOLS }),
	prompt: str({ max: MAX_LANE_PROMPT_LENGTH }),
});
export type LaneConfig = Static<typeof LaneConfig>;

export const LaneConfigPatch = obj({
	model: opt(ModelChoiceOrNull),
	fallbacks: opt(arr(ModelChoice, { max: MAX_FALLBACKS })),
	tools: opt(arr(str({ min: 1, max: MAX_LANE_TOOL_LENGTH }), { max: MAX_LANE_TOOLS })),
	prompt: opt(str({ max: MAX_LANE_PROMPT_LENGTH })),
});
export type LaneConfigPatch = Static<typeof LaneConfigPatch>;

export const LanesConfig = obj({
	explorer: LaneConfig,
	librarian: LaneConfig,
	oracle: LaneConfig,
	designer: LaneConfig,
	fixer: LaneConfig,
});
export type LanesConfig = Static<typeof LanesConfig>;

export const LanesPatch = obj({
	explorer: opt(LaneConfigPatch),
	librarian: opt(LaneConfigPatch),
	oracle: opt(LaneConfigPatch),
	designer: opt(LaneConfigPatch),
	fixer: opt(LaneConfigPatch),
});
export type LanesPatch = Static<typeof LanesPatch>;

export const OH_MY_ROAM_FIELDS = {
	enabled: bool(),
	enforcement: EnforcementLevel,
	contractPreset: ContractPreset,
	modelPolicy: ModelPolicy,
	allowReadCommands: bool(),
	extraRules: str({ max: MAX_EXTRA_RULES_LENGTH }),
	lanes: LanesConfig,
};

export const OhMyRoamValue = obj(OH_MY_ROAM_FIELDS);
export type OhMyRoamValue = Static<typeof OhMyRoamValue>;

export const OhMyRoamPatch = obj({
	enabled: opt(bool()),
	enforcement: opt(EnforcementLevel),
	contractPreset: opt(ContractPreset),
	modelPolicy: opt(ModelPolicy),
	allowReadCommands: opt(bool()),
	extraRules: opt(str({ max: MAX_EXTRA_RULES_LENGTH })),
	lanes: opt(LanesPatch),
});
export type OhMyRoamPatch = Static<typeof OhMyRoamPatch>;

export const DEFAULT_LANES: LanesConfig = {
	explorer: {
		model: null,
		fallbacks: [],
		tools: ["read", "bash"],
		prompt:
			"Read-only codebase exploration: locate files, symbols, and patterns quickly and report concrete paths and line numbers.",
	},
	librarian: {
		model: null,
		fallbacks: [],
		tools: ["read"],
		prompt:
			"Documentation and API research specialist: verify library behavior, schemas, and docs and cite exact sources.",
	},
	oracle: {
		model: null,
		fallbacks: [],
		tools: ["read", "bash"],
		prompt:
			"Architecture, risk review, and independent verification specialist: audit plans, diffs, and test results critically.",
	},
	designer: {
		model: null,
		fallbacks: [],
		tools: [],
		prompt:
			"UI/UX and visual polish specialist: own layout, styling, typography, spacing, responsiveness, and interaction states.",
	},
	fixer: {
		model: null,
		fallbacks: [],
		tools: [],
		prompt:
			"Focused implementation specialist: execute bounded code edits, bug fixes, and targeted tests within the assigned scope.",
	},
};

export const DEFAULT_OH_MY_ROAM: OhMyRoamValue = {
	enabled: false,
	enforcement: "guard",
	contractPreset: "standard",
	modelPolicy: "pinned",
	allowReadCommands: true,
	extraRules: "",
	lanes: DEFAULT_LANES,
};

export const OhMyRoamConfigKind = ohMyRoamPlugin.thing("config", {
	version: 1,
	make: { atLeast: { people: editor, agents: admin } },
	override: true,
	state: OH_MY_ROAM_FIELDS,
	methods: {
		set: method(OhMyRoamPatch),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["enabled", "enforcement", "contractPreset", "modelPolicy", "allowReadCommands", "extraRules", "lanes"],
			atLeast: viewer,
		},
		edit: {
			label: messages.message("tickEdit"),
			gives: ["read", "set"],
			atLeast: { people: editor, agents: admin },
		},
	},
	input: OhMyRoamPatch,
	seed: { name: "Oh My Roam", input: {} },
});

export type OhMyRoamConfigId = IdOf<typeof OhMyRoamConfigKind>;
export const OhMyRoamConfigId = str<OhMyRoamConfigId>();
