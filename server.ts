// Oh My Roam server facet: stores OhMyRoamConfigKind state per thing.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	DEFAULT_OH_MY_ROAM,
	LANE_IDS,
	type LanesConfig,
	type LanesPatch,
	OhMyRoamConfigKind,
	OhMyRoamValue,
} from "./contract.ts";
import { ohMyRoamPlugin } from "./plugin.ts";

const ConfigStored = ohMyRoamPlugin.thingValue(OhMyRoamConfigKind, "value", {
	version: 1,
	schema: OhMyRoamValue,
	empty: DEFAULT_OH_MY_ROAM,
});

function mergeLanes(base: LanesConfig, patch: LanesPatch | undefined): LanesConfig {
	if (patch === undefined) return base;
	const next: LanesConfig = { ...base };
	for (const id of LANE_IDS) {
		const lanePatch = patch[id];
		if (lanePatch === undefined) continue;
		const current = base[id];
		next[id] = {
			model: lanePatch.model === undefined ? current.model : lanePatch.model,
			fallbacks: lanePatch.fallbacks === undefined ? current.fallbacks : [...lanePatch.fallbacks],
			tools: lanePatch.tools === undefined ? current.tools : [...lanePatch.tools],
			prompt: lanePatch.prompt === undefined ? current.prompt : lanePatch.prompt,
		};
	}
	return next;
}

export default defineFacet((host) => {
	thingServer(host, OhMyRoamConfigKind, {
		values: [ConfigStored],
		implement: ({ thing, self }) => {
			const stored = ConfigStored.at(self, thing);
			return {
				enabled: () => self.derive([stored.value], ([v]) => v.enabled),
				enforcement: () => self.derive([stored.value], ([v]) => v.enforcement),
				contractPreset: () => self.derive([stored.value], ([v]) => v.contractPreset),
				modelPolicy: () => self.derive([stored.value], ([v]) => v.modelPolicy),
				allowReadCommands: () => self.derive([stored.value], ([v]) => v.allowReadCommands),
				extraRules: () => self.derive([stored.value], ([v]) => v.extraRules),
				lanes: () => self.derive([stored.value], ([v]) => v.lanes),
				set: async (patch, ctx) => {
					await stored.update((now) => {
						if (patch.enabled !== undefined) now.enabled = patch.enabled;
						if (patch.enforcement !== undefined) now.enforcement = patch.enforcement;
						if (patch.contractPreset !== undefined) now.contractPreset = patch.contractPreset;
						if (patch.modelPolicy !== undefined) now.modelPolicy = patch.modelPolicy;
						if (patch.allowReadCommands !== undefined) now.allowReadCommands = patch.allowReadCommands;
						if (patch.extraRules !== undefined) now.extraRules = patch.extraRules;
						if (patch.lanes !== undefined) now.lanes = mergeLanes(now.lanes, patch.lanes);
						return now;
					}, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input }, ctx) => {
			await ConfigStored.start(
				thing,
				{
					enabled: input.enabled ?? DEFAULT_OH_MY_ROAM.enabled,
					enforcement: input.enforcement ?? DEFAULT_OH_MY_ROAM.enforcement,
					contractPreset: input.contractPreset ?? DEFAULT_OH_MY_ROAM.contractPreset,
					modelPolicy: input.modelPolicy ?? DEFAULT_OH_MY_ROAM.modelPolicy,
					allowReadCommands: input.allowReadCommands ?? DEFAULT_OH_MY_ROAM.allowReadCommands,
					extraRules: input.extraRules ?? DEFAULT_OH_MY_ROAM.extraRules,
					lanes: mergeLanes(DEFAULT_OH_MY_ROAM.lanes, input.lanes),
				},
				ctx,
			);
		},
	});
});
