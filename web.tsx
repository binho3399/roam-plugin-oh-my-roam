// Oh My Roam web facet: registers Settings/Make forms and composer footer toggle.
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CallSplitIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { OhMyRoamConfigKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { CONFIG_READ, OhMyRoamMake, OhMyRoamSettings } from "./oh-my-roam-form.tsx";
import { OhMyRoamFooter } from "./oh-my-roam-toggle.tsx";
import { ohMyRoamPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	thingPage(self, OhMyRoamConfigKind, {
		title: messages.message("kindTitle"),
		icon: CallSplitIcon,
		views: [],
		configuration: true,
		make: { component: OhMyRoamMake },
		settings: { component: OhMyRoamSettings, read: CONFIG_READ },
		hiddenLine: messages.message("hiddenLine"),
	});
	composerPart(self, {
		slot: "footer",
		part: ohMyRoamPlugin.id("toggle"),
		component: OhMyRoamFooter,
	});
	self.contribute(Translations, messages.translations);
});
