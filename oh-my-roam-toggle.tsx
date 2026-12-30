// Composer footer toggle and status popover for Oh My Roam in a session.
import { Button } from "@earendil-works/elanor-react";
import { type IdOf, idOf, type SessionId } from "@earendil-works/pi-roam/v1";
import {
	CallSplitIcon,
	ErrorLine,
	Popover,
	SettingsIcon,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	usePopup,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useId } from "react";
import {
	type ContractPreset,
	DEFAULT_OH_MY_ROAM,
	type EnforcementLevel,
	LANE_IDS,
	type ModelPolicy,
	OhMyRoamConfigKind,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./styles.module.css";

const CHIP_READ = ["enabled", "enforcement"] as const;

const PANEL_READ = [
	"enabled",
	"enforcement",
	"contractPreset",
	"modelPolicy",
	"allowReadCommands",
	"extraRules",
	"lanes",
] as const;

const MAKES = ["makes"] as const;

const ENFORCEMENT_LABEL_KEY: Record<EnforcementLevel, "enfInstructShort" | "enfGuardShort" | "enfBlockShort"> = {
	instruct: "enfInstructShort",
	guard: "enfGuardShort",
	block: "enfBlockShort",
};

const PRESET_LABEL_KEY: Record<ContractPreset, "presetStandard" | "presetReviewHeavy" | "presetDelegateOnly"> = {
	standard: "presetStandard",
	"review-heavy": "presetReviewHeavy",
	"delegate-only": "presetDelegateOnly",
};

const MODEL_POLICY_LABEL_KEY: Record<ModelPolicy, "policyPinnedShort" | "policyFlexibleShort"> = {
	pinned: "policyPinnedShort",
	flexible: "policyFlexibleShort",
};

export function OhMyRoamFooter({ where }: ComposerButtonProps) {
	return where.session ? <OhMyRoamChip session={where.session} /> : null;
}

function OhMyRoamChip({ session }: { readonly session: SessionId }) {
	const popup = usePopup();
	const label = useId();
	const { t } = useMessages(messages);
	const listed = useThings(session, { kind: OhMyRoamConfigKind });
	const row = listed.kind === "ready" ? listed.rows.at(-1) : undefined;
	const configId = row === undefined ? undefined : idOf(OhMyRoamConfigKind, row);
	const hold = useThing(OhMyRoamConfigKind, session, configId, CHIP_READ);
	const data = hold.kind === "ready" ? hold.held.data : DEFAULT_OH_MY_ROAM;
	const enabled = hold.kind === "ready" && data.enabled;
	const enforcementLabel = t(ENFORCEMENT_LABEL_KEY[data.enforcement]);

	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				className={styles.trigger}
				data-enabled={enabled ? "true" : "false"}
				aria-label={t("panelTitle")}
				title={enabled ? `${t("panelTitle")} (${enforcementLabel})` : t("panelTitle")}
			>
				<CallSplitIcon aria-hidden="true" />
				{enabled ? (
					<span className={styles.badge} data-enforcement={data.enforcement}>
						{enforcementLabel}
					</span>
				) : null}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="top" align="start" sideOffset={8} collisionPadding={12}>
					<Popover.Popup className={styles.panel} aria-labelledby={label}>
						{popup.open ? (
							<OhMyRoamPanel
								session={session}
								configId={configId}
								listedReady={listed.kind === "ready"}
								label={label}
								isLocal={row?.from === null}
								onClose={() => popup.onOpenChange(false)}
							/>
						) : null}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

function OhMyRoamPanel({
	session,
	configId,
	listedReady,
	label,
	isLocal,
	onClose,
}: {
	readonly session: SessionId;
	readonly configId: IdOf<typeof OhMyRoamConfigKind> | undefined;
	readonly listedReady: boolean;
	readonly label: string;
	readonly isLocal: boolean;
	readonly onClose: () => void;
}) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useThing(OhMyRoamConfigKind, session, configId, PANEL_READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const data = held ? held.data : DEFAULT_OH_MY_ROAM;
	const edit = isLocal ? held?.can.edit : undefined;
	const editAction = useAction(edit);
	const sessionWorkspace = useWorkspace(isLocal ? undefined : session, MAKES);
	const canMake =
		sessionWorkspace.kind === "ready" && sessionWorkspace.held.data.makes.includes(OhMyRoamConfigKind.name);
	const makeAction = useAction(sessionWorkspace.kind === "ready" ? sessionWorkspace.held : undefined);
	const makeIn = useMakeIn();
	const { allowReadCommands, contractPreset, enforcement, extraRules } = data;
	const trimmedExtraRules = extraRules.trim();
	const readShellAllowed = enforcement === "instruct" || (contractPreset !== "delegate-only" && allowReadCommands);
	const readyToToggle = listedReady && (configId === undefined || hold.kind === "ready");

	const toggle = async () => {
		if (!readyToToggle) return;
		const nextEnabled = !data.enabled;
		if (isLocal) {
			if (edit === undefined) return;
			await editAction.run((ctx) => edit.set({ enabled: nextEnabled }, ctx));
			return;
		}
		if (!canMake) return;
		await makeAction.run((ctx) =>
			makeIn(
				session,
				OhMyRoamConfigKind,
				{
					name: "Oh My Roam",
					input: {
						enabled: nextEnabled,
						enforcement: data.enforcement,
						contractPreset: data.contractPreset,
						modelPolicy: data.modelPolicy,
						allowReadCommands: data.allowReadCommands,
						extraRules: data.extraRules,
						lanes: data.lanes,
					},
				},
				ctx,
			),
		);
	};

	return (
		<>
			<div className={styles.panelHeader}>
				<h2 className={styles.panelTitle} id={label}>
					{t("panelTitle")}
				</h2>
				<span className={styles.pill} data-enabled={data.enabled ? "true" : "false"}>
					{data.enabled ? t("statusOn") : t("statusOff")}
				</span>
			</div>
			<div className={styles.meta}>
				<div className={styles.metaRow}>
					<span>{t("fieldEnforcement")}</span>
					<strong>{t(ENFORCEMENT_LABEL_KEY[data.enforcement])}</strong>
				</div>
				<div className={styles.metaRow}>
					<span>{t("fieldPreset")}</span>
					<strong>{t(PRESET_LABEL_KEY[data.contractPreset])}</strong>
				</div>
				<div className={styles.metaRow}>
					<span>{t("fieldModelPolicy")}</span>
					<strong>{t(MODEL_POLICY_LABEL_KEY[data.modelPolicy])}</strong>
				</div>
				<div className={styles.metaRow}>
					<span>{t("panelReadShell")}</span>
					<strong>{readShellAllowed ? t("statusAllowed") : t("statusBlocked")}</strong>
				</div>
				<div className={styles.metaRow}>
					<span>{t("panelExtraRules")}</span>
					<strong title={trimmedExtraRules || undefined}>
						{trimmedExtraRules ? t("statusSet") : t("statusNone")}
					</strong>
				</div>
			</div>
			<div className={styles.lanesSummary}>
				{LANE_IDS.map((id) => {
					const lane = data.lanes[id];
					const labelText = lane.model ? `${lane.model.model} (${lane.model.thinking})` : t("inheritModel");
					const fbSuffix = lane.fallbacks.length > 0 ? ` +${lane.fallbacks.length}` : "";
					return (
						<div key={id} className={styles.laneSummaryRow}>
							<span>@{id}</span>
							<span className={styles.laneSummaryModel} title={labelText + fbSuffix}>
								{labelText}
								{fbSuffix}
							</span>
						</div>
					);
				})}
			</div>
			<div className={styles.panelActions}>
				<Button
					hierarchy={data.enabled ? "secondary" : "primary"}
					disabled={!readyToToggle || (isLocal ? edit === undefined : !canMake)}
					pending={editAction.pending || makeAction.pending}
					onClick={() => void toggle()}
				>
					{data.enabled ? t("turnOff") : t("turnOn")}
				</Button>
				{configId !== undefined ? (
					<Button
						hierarchy="tertiary"
						iconStart={<SettingsIcon aria-hidden="true" />}
						onClick={() => {
							onClose();
							links.open({ kind: "thing", workspace: session, thing: configId }, { kind: "settings" });
						}}
					>
						{t("openSettings")}
					</Button>
				) : null}
			</div>
			{!isLocal ? (
				<p className={styles.note}>{configId === undefined ? t("noConfigNote") : t("inheritedNote")}</p>
			) : null}
			<ErrorLine text={editAction.error ?? makeAction.error} />
		</>
	);
}
