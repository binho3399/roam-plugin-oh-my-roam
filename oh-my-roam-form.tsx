// Make and Settings forms for OhMyRoamConfigKind, including per-lane ModelPicker & fallbacks.
import { Button, Field, Input, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import type { ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import {
	CheckRow,
	ErrorLine,
	type MakeProps,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SheetFrame,
	SwitchRow,
	TextRow,
	type ThingSettingsProps,
	useAction,
	useMakeState,
	useMessages,
	useOverriddenStart,
	useSheet,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { firstOffered, ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { useEffect, useRef, useState } from "react";
import {
	type ContractPreset,
	DEFAULT_OH_MY_ROAM,
	type EnforcementLevel,
	LANE_IDS,
	type LaneConfig,
	type LaneConfigPatch,
	type LaneId,
	type LanesConfig,
	type LanesPatch,
	MAX_EXTRA_RULES_LENGTH,
	MAX_FALLBACKS,
	MAX_LANE_PROMPT_LENGTH,
	MAX_LANE_TOOL_LENGTH,
	MAX_LANE_TOOLS,
	type ModelPolicy,
	OhMyRoamConfigKind,
	type OhMyRoamPatch,
	type OhMyRoamValue,
} from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./styles.module.css";

export const CONFIG_READ = [
	"enabled",
	"enforcement",
	"contractPreset",
	"modelPolicy",
	"allowReadCommands",
	"extraRules",
	"lanes",
] as const;

const EXTRA_RULES_SHEET = "extra-rules";

type LaneDraft = {
	readonly tools?: string;
	readonly prompt?: string;
};

type LaneValidationErrorKey = "errLaneToolsTooMany" | "errLaneToolTooLong" | "errLanePromptTooLong";

function getLaneValidationError(tools: readonly string[], prompt: string): LaneValidationErrorKey | undefined {
	if (tools.length > MAX_LANE_TOOLS) return "errLaneToolsTooMany";
	if (tools.some((tool) => tool.length > MAX_LANE_TOOL_LENGTH)) return "errLaneToolTooLong";
	if (prompt.length > MAX_LANE_PROMPT_LENGTH) return "errLanePromptTooLong";
	return undefined;
}

function getExtraRulesError(value: string, t: (key: "errExtraRulesTooLong") => string): string | undefined {
	return value.length > MAX_EXTRA_RULES_LENGTH ? t("errExtraRulesTooLong") : undefined;
}

function useLaneDrafts() {
	const [laneDrafts, setLaneDrafts] = useState<Partial<Record<LaneId, LaneDraft>>>({});

	const setLaneDraftField = (laneId: LaneId, field: "tools" | "prompt", value: string | undefined) => {
		setLaneDrafts((prev) => {
			const current = prev[laneId];
			const nextDraft: LaneDraft = {
				...current,
				[field]: value,
			};
			if (nextDraft.tools === undefined && nextDraft.prompt === undefined) {
				if (!(laneId in prev)) return prev;
				const copy = { ...prev };
				delete copy[laneId];
				return copy;
			}
			return { ...prev, [laneId]: nextDraft };
		});
	};

	return { laneDrafts, setLaneDraftField };
}

function FieldLabelWithCount({
	label,
	length,
	max,
}: {
	readonly label: string;
	readonly length: number;
	readonly max: number;
}) {
	return (
		<div className={styles.fieldHeader}>
			<Field.Label>{label}</Field.Label>
			<span className={styles.charCount} data-over={length > max ? "true" : "false"}>
				{length}/{max}
			</span>
		</div>
	);
}

function parseTools(raw: string): string[] {
	return raw
		.split(",")
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
}

const LANE_LABEL_KEY: Record<LaneId, "laneExplorer" | "laneLibrarian" | "laneOracle" | "laneDesigner" | "laneFixer"> = {
	explorer: "laneExplorer",
	librarian: "laneLibrarian",
	oracle: "laneOracle",
	designer: "laneDesigner",
	fixer: "laneFixer",
};

function laneSheetKey(laneId: LaneId): string {
	return `lane:${laneId}`;
}

function formatLaneSummary(lane: LaneConfig, inheritLabel: string): string {
	const primary = lane.model ? `${lane.model.model} (${lane.model.thinking})` : inheritLabel;
	return lane.fallbacks.length > 0 ? `${primary} +${lane.fallbacks.length}` : primary;
}

function mergeLane(base: LaneConfig, patch?: LaneConfigPatch): LaneConfig {
	if (patch === undefined) return base;
	return {
		model: patch.model !== undefined ? patch.model : base.model,
		fallbacks: patch.fallbacks !== undefined ? [...patch.fallbacks] : base.fallbacks,
		tools: patch.tools !== undefined ? [...patch.tools] : base.tools,
		prompt: patch.prompt !== undefined ? patch.prompt : base.prompt,
	};
}

function mergeLanes(base: LanesConfig, patch?: LanesPatch): LanesConfig {
	if (patch === undefined) return base;
	return {
		explorer: mergeLane(base.explorer, patch.explorer),
		librarian: mergeLane(base.librarian, patch.librarian),
		oracle: mergeLane(base.oracle, patch.oracle),
		designer: mergeLane(base.designer, patch.designer),
		fixer: mergeLane(base.fixer, patch.fixer),
	};
}

type MakeFormProps = MakeProps<OhMyRoamPatch>;

export function OhMyRoamMake({ overrides, ...props }: MakeFormProps) {
	return overrides === undefined ? (
		<MakeBody {...props} start={DEFAULT_OH_MY_ROAM} />
	) : (
		<MakeFromThing {...props} thing={overrides} />
	);
}

function MakeFromThing({ thing, ...props }: MakeFormProps & { readonly thing: ThingId }) {
	const { start } = useOverriddenStart(
		OhMyRoamConfigKind,
		props.workspace,
		thing,
		CONFIG_READ,
		(data): OhMyRoamValue => ({
			enabled: data.enabled,
			enforcement: data.enforcement,
			contractPreset: data.contractPreset,
			modelPolicy: data.modelPolicy,
			allowReadCommands: data.allowReadCommands,
			extraRules: data.extraRules,
			lanes: data.lanes,
		}),
		DEFAULT_OH_MY_ROAM,
	);
	return start === undefined ? null : <MakeBody {...props} start={start} />;
}

function MakeBody({ workspace, onState, start, blocked, prefill }: MakeFormProps & { readonly start: OhMyRoamValue }) {
	const { t } = useMessages(messages);
	const sheet = useSheet();
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [enabled, setEnabled] = useState(prefill?.enabled ?? start.enabled);
	const [enforcement, setEnforcement] = useState<EnforcementLevel>(prefill?.enforcement ?? start.enforcement);
	const [contractPreset, setContractPreset] = useState<ContractPreset>(
		prefill?.contractPreset ?? start.contractPreset,
	);
	const [modelPolicy, setModelPolicy] = useState<ModelPolicy>(prefill?.modelPolicy ?? start.modelPolicy);
	const [allowReadCommands, setAllowReadCommands] = useState(prefill?.allowReadCommands ?? start.allowReadCommands);
	const [extraRules, setExtraRules] = useState(prefill?.extraRules ?? start.extraRules);
	const [lanes, setLanes] = useState<LanesConfig>(() => mergeLanes(start.lanes, prefill?.lanes));
	const { laneDrafts, setLaneDraftField } = useLaneDrafts();

	const updateDraftLane = (laneId: LaneId, patch: LaneConfigPatch) => {
		setLanes((prev) => ({ ...prev, [laneId]: mergeLane(prev[laneId], patch) }));
	};

	const extraRulesError = getExtraRulesError(extraRules, t);
	let laneErrorKey: LaneValidationErrorKey | undefined;
	for (const laneId of LANE_IDS) {
		const draft = laneDrafts[laneId];
		const laneTools = draft?.tools !== undefined ? parseTools(draft.tools) : lanes[laneId].tools;
		const lanePrompt = draft?.prompt ?? lanes[laneId].prompt;
		laneErrorKey = getLaneValidationError(laneTools, lanePrompt);
		if (laneErrorKey !== undefined) break;
	}
	const laneDraftError = laneErrorKey !== undefined ? t(laneErrorKey) : undefined;
	const formError = extraRulesError ?? laneDraftError;

	useMakeState(
		onState,
		() =>
			formError !== undefined
				? { kind: "missing", line: formError }
				: {
						kind: "ready",
						input: {
							enabled,
							enforcement,
							contractPreset,
							modelPolicy,
							allowReadCommands,
							extraRules: extraRules.trim(),
							lanes,
						},
					},
		[enabled, enforcement, contractPreset, modelPolicy, allowReadCommands, extraRules, formError, lanes],
	);

	const enforcementOptions = [
		{ value: "instruct" as const, label: t("enfInstruct") },
		{ value: "guard" as const, label: t("enfGuard") },
		{ value: "block" as const, label: t("enfBlock") },
	];
	const presetOptions = [
		{ value: "standard" as const, label: t("presetStandard") },
		{ value: "review-heavy" as const, label: t("presetReviewHeavy") },
		{ value: "delegate-only" as const, label: t("presetDelegateOnly") },
	];
	const policyOptions = [
		{ value: "pinned" as const, label: t("policyPinned") },
		{ value: "flexible" as const, label: t("policyFlexible") },
	];

	const openLaneId = LANE_IDS.find((id) => sheet.isOpen(laneSheetKey(id)));

	return (
		<Stack align="stretch" gap="small" data-oh-my-roam-make="">
			<RowList>
				<CheckRow
					label={t("fieldEnabled")}
					description={t("fieldEnabledDesc")}
					checked={enabled}
					disabled={blocked}
					onChange={setEnabled}
				/>
				<PickRow
					presentation="dropdown"
					label={t("fieldEnforcement")}
					description={t("fieldEnforcementDesc")}
					options={enforcementOptions}
					value={enforcement}
					onPick={blocked ? undefined : setEnforcement}
				/>
				<PickRow
					presentation="dropdown"
					label={t("fieldPreset")}
					description={t("fieldPresetDesc")}
					options={presetOptions}
					value={contractPreset}
					onPick={blocked ? undefined : setContractPreset}
				/>
				<PickRow
					presentation="dropdown"
					label={t("fieldModelPolicy")}
					description={t("fieldModelPolicyDesc")}
					options={policyOptions}
					value={modelPolicy}
					onPick={blocked ? undefined : setModelPolicy}
				/>
				<CheckRow
					label={t("fieldAllowRead")}
					description={t("fieldAllowReadDesc")}
					checked={allowReadCommands}
					disabled={blocked}
					onChange={setAllowReadCommands}
				/>
			</RowList>
			<Field.Root className={styles.field}>
				<FieldLabelWithCount label={t("fieldExtraRules")} length={extraRules.length} max={MAX_EXTRA_RULES_LENGTH} />
				<TextArea
					disabled={blocked}
					maxLength={MAX_EXTRA_RULES_LENGTH}
					placeholder={t("fieldExtraRulesPlaceholder")}
					rows={4}
					value={extraRules}
					onValueChange={setExtraRules}
				/>
				<ErrorLine text={extraRulesError} />
			</Field.Root>
			<RowHeading>{t("lanesHeading")}</RowHeading>
			<RowNote>{t("lanesNote")}</RowNote>
			<RowList>
				{LANE_IDS.map((laneId) => (
					<ValueRow
						key={laneId}
						data={{ "data-oh-my-roam-lane": laneId }}
						label={t(LANE_LABEL_KEY[laneId])}
						value={formatLaneSummary(lanes[laneId], t("inheritModel"))}
						onChoose={blocked ? undefined : () => sheet.open(laneSheetKey(laneId))}
					/>
				))}
			</RowList>
			<ErrorLine text={laneDraftError} />
			{openLaneId !== undefined ? (
				<SheetFrame onClose={sheet.close} title={t(LANE_LABEL_KEY[openLaneId])}>
					<LaneSheet
						key={openLaneId}
						laneId={openLaneId}
						lane={lanes[openLaneId]}
						draft={laneDrafts[openLaneId]}
						onDraftChange={(field, value) => setLaneDraftField(openLaneId, field, value)}
						workspace={workspace}
						models={models}
						canEdit={!blocked}
						pending={Boolean(blocked)}
						autoApplyDetails
						onUpdate={(patch) => {
							updateDraftLane(openLaneId, patch);
							return true;
						}}
					/>
				</SheetFrame>
			) : null}
		</Stack>
	);
}

type ConfigEdit = ThingSettingsProps<typeof OhMyRoamConfigKind, typeof CONFIG_READ>["held"]["can"]["edit"];

export function OhMyRoamSettings({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof OhMyRoamConfigKind, typeof CONFIG_READ>) {
	const { enabled, enforcement, contractPreset, modelPolicy, allowReadCommands, extraRules, lanes } = held.data;
	const edit = readOnly ? undefined : held.can.edit;
	const sheet = useSheet();
	const { t } = useMessages(messages);
	const offered = useSessionModels(workspace, "new");
	const models = offered.kind === "ready" ? offered.rows : undefined;
	const [draftExtraRules, setDraftExtraRules] = useState<string | undefined>();
	const { laneDrafts, setLaneDraftField } = useLaneDrafts();

	const enforcementOptions = [
		{ value: "instruct" as const, label: t("enfInstruct") },
		{ value: "guard" as const, label: t("enfGuard") },
		{ value: "block" as const, label: t("enfBlock") },
	];
	const presetOptions = [
		{ value: "standard" as const, label: t("presetStandard") },
		{ value: "review-heavy" as const, label: t("presetReviewHeavy") },
		{ value: "delegate-only" as const, label: t("presetDelegateOnly") },
	];
	const policyOptions = [
		{ value: "pinned" as const, label: t("policyPinned") },
		{ value: "flexible" as const, label: t("policyFlexible") },
	];

	const openLaneId = LANE_IDS.find((id) => sheet.isOpen(laneSheetKey(id)));

	return (
		<>
			<RowList>
				<ToggleSettingRow
					label={t("fieldEnabled")}
					description={t("fieldEnabledDesc")}
					checked={enabled}
					edit={edit}
					buildPatch={(next) => ({ enabled: next })}
				/>
				<PickSettingRow
					label={t("fieldEnforcement")}
					description={t("fieldEnforcementDesc")}
					options={enforcementOptions}
					value={enforcement}
					edit={edit}
					buildPatch={(next) => ({ enforcement: next })}
				/>
				<PickSettingRow
					label={t("fieldPreset")}
					description={t("fieldPresetDesc")}
					options={presetOptions}
					value={contractPreset}
					edit={edit}
					buildPatch={(next) => ({ contractPreset: next })}
				/>
				<PickSettingRow
					label={t("fieldModelPolicy")}
					description={t("fieldModelPolicyDesc")}
					options={policyOptions}
					value={modelPolicy}
					edit={edit}
					buildPatch={(next) => ({ modelPolicy: next })}
				/>
				<ToggleSettingRow
					label={t("fieldAllowRead")}
					description={t("fieldAllowReadDesc")}
					checked={allowReadCommands}
					edit={edit}
					buildPatch={(next) => ({ allowReadCommands: next })}
				/>
			</RowList>
			<RowHeading>{t("fieldExtraRules")}</RowHeading>
			<RowList>
				<TextRow
					data={{ "data-oh-my-roam-extra-rules": "" }}
					empty={t("extraRulesEmpty")}
					{...(edit === undefined && extraRules === "" ? {} : { onChoose: () => sheet.open(EXTRA_RULES_SHEET) })}
					text={extraRules}
				/>
			</RowList>
			<RowHeading>{t("lanesHeading")}</RowHeading>
			<RowNote>{t("lanesNote")}</RowNote>
			<RowList>
				{LANE_IDS.map((laneId) => (
					<ValueRow
						key={laneId}
						data={{ "data-oh-my-roam-lane": laneId }}
						label={t(LANE_LABEL_KEY[laneId])}
						value={formatLaneSummary(lanes[laneId], t("inheritModel"))}
						onChoose={() => sheet.open(laneSheetKey(laneId))}
					/>
				))}
			</RowList>
			{sheet.isOpen(EXTRA_RULES_SHEET) ? (
				<SheetFrame onClose={sheet.close} title={t("fieldExtraRules")}>
					<ExtraRulesSheet
						extraRules={extraRules}
						draftRules={draftExtraRules}
						onDraftChange={setDraftExtraRules}
						edit={edit}
					/>
				</SheetFrame>
			) : null}
			{openLaneId !== undefined ? (
				<SheetFrame onClose={sheet.close} title={t(LANE_LABEL_KEY[openLaneId])}>
					<SettingsLaneSheet
						key={openLaneId}
						laneId={openLaneId}
						lane={lanes[openLaneId]}
						draft={laneDrafts[openLaneId]}
						onDraftChange={(field, value) => setLaneDraftField(openLaneId, field, value)}
						workspace={workspace}
						models={models}
						edit={edit}
					/>
				</SheetFrame>
			) : null}
		</>
	);
}

function ToggleSettingRow({
	label,
	description,
	checked,
	edit,
	buildPatch,
}: {
	readonly label: string;
	readonly description: string;
	readonly checked: boolean;
	readonly edit: ConfigEdit | undefined;
	readonly buildPatch: (next: boolean) => OhMyRoamPatch;
}) {
	const action = useAction(edit);
	return (
		<>
			<SwitchRow
				label={label}
				description={description}
				checked={checked}
				disabled={action.pending}
				onChange={
					edit === undefined ? undefined : (next) => void action.run((ctx) => edit.set(buildPatch(next), ctx))
				}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}

function PickSettingRow<T extends string>({
	label,
	description,
	options,
	value,
	edit,
	buildPatch,
}: {
	readonly label: string;
	readonly description: string;
	readonly options: { value: T; label: string }[];
	readonly value: T;
	readonly edit: ConfigEdit | undefined;
	readonly buildPatch: (next: T) => OhMyRoamPatch;
}) {
	const action = useAction(edit);
	return (
		<>
			<PickRow
				presentation="dropdown"
				pending={action.pending}
				label={label}
				description={description}
				options={options}
				value={value}
				onPick={
					edit === undefined ? undefined : (next) => void action.run((ctx) => edit.set(buildPatch(next), ctx))
				}
			/>
			<ErrorLine text={action.error} />
		</>
	);
}

function ExtraRulesSheet({
	extraRules,
	draftRules,
	onDraftChange,
	edit,
}: {
	readonly extraRules: string;
	readonly draftRules: string | undefined;
	readonly onDraftChange: (value: string | undefined) => void;
	readonly edit: ConfigEdit | undefined;
}) {
	const { t } = useMessages(messages);
	const action = useAction(edit);
	const [saved, setSaved] = useState(false);

	if (edit === undefined) {
		return <Text className={styles.readOnlyText}>{extraRules === "" ? t("extraRulesEmpty") : extraRules}</Text>;
	}

	const shownRules = draftRules ?? extraRules;
	const dirty = draftRules !== undefined && draftRules !== extraRules;
	const rulesError = getExtraRulesError(shownRules, t);

	const handleSave = async () => {
		if (!dirty || rulesError !== undefined || action.pending) return;
		setSaved(false);
		const res = await action.run((ctx) => edit.set({ extraRules: shownRules.trim() }, ctx));
		if (res.kind === "done") {
			onDraftChange(undefined);
			setSaved(true);
		}
	};

	return (
		<Stack align="stretch" gap="small">
			<Field.Root className={styles.field}>
				<FieldLabelWithCount label={t("fieldExtraRules")} length={shownRules.length} max={MAX_EXTRA_RULES_LENGTH} />
				<TextArea
					autoFocus
					disabled={action.pending}
					maxLength={MAX_EXTRA_RULES_LENGTH}
					placeholder={t("fieldExtraRulesPlaceholder")}
					rows={8}
					value={shownRules}
					onValueChange={(value: string) => {
						setSaved(false);
						onDraftChange(value === extraRules ? undefined : value);
					}}
				/>
			</Field.Root>
			<Stack direction="row" align="center" gap="small">
				<Button
					disabled={!dirty || rulesError !== undefined}
					pending={action.pending}
					onClick={() => void handleSave()}
				>
					{t("save")}
				</Button>
				{saved && !dirty ? <Text>{t("saved")}</Text> : null}
			</Stack>
			<ErrorLine text={rulesError ?? action.error} />
		</Stack>
	);
}

function SettingsLaneSheet({
	laneId,
	lane,
	draft,
	onDraftChange,
	workspace,
	models,
	edit,
}: {
	readonly laneId: LaneId;
	readonly lane: LaneConfig;
	readonly draft: LaneDraft | undefined;
	readonly onDraftChange: (field: "tools" | "prompt", value: string | undefined) => void;
	readonly workspace: WorkspaceId;
	readonly models: readonly ProviderRows[] | undefined;
	readonly edit: ConfigEdit | undefined;
}) {
	const action = useAction(edit);
	const updateLane = async (patch: LaneConfigPatch): Promise<boolean> => {
		if (edit === undefined) return false;
		const res = await action.run((ctx) => edit.set({ lanes: { [laneId]: patch } }, ctx));
		return res.kind === "done";
	};

	return (
		<LaneSheet
			laneId={laneId}
			lane={lane}
			draft={draft}
			onDraftChange={onDraftChange}
			workspace={workspace}
			models={models}
			canEdit={edit !== undefined}
			pending={action.pending}
			error={action.error}
			onUpdate={updateLane}
		/>
	);
}

function LaneSheet({
	laneId,
	lane,
	draft,
	onDraftChange,
	workspace,
	models,
	canEdit,
	pending,
	error,
	autoApplyDetails,
	onUpdate,
}: {
	readonly laneId: LaneId;
	readonly lane: LaneConfig;
	readonly draft: LaneDraft | undefined;
	readonly onDraftChange: (field: "tools" | "prompt", value: string | undefined) => void;
	readonly workspace: WorkspaceId;
	readonly models: readonly ProviderRows[] | undefined;
	readonly canEdit: boolean;
	readonly pending: boolean;
	readonly error?: string;
	readonly autoApplyDetails?: boolean;
	readonly onUpdate: (patch: LaneConfigPatch) => Promise<boolean> | boolean;
}) {
	const { t } = useMessages(messages);
	const toolsString = lane.tools.join(", ");
	const draftTools = draft?.tools;
	const draftPrompt = draft?.prompt;
	const nextFallbackIdRef = useRef(lane.fallbacks.length + 1);
	const pendingFallbackOpRef = useRef<
		{ readonly kind: "add" } | { readonly kind: "remove"; readonly index: number } | null
	>(null);
	const [fallbackIds, setFallbackIds] = useState<number[]>(() => lane.fallbacks.map((_, i) => i + 1));

	useEffect(() => {
		setFallbackIds((prev) => {
			if (prev.length === lane.fallbacks.length) return prev;
			const pendingOp = pendingFallbackOpRef.current;
			if (pendingOp?.kind === "add" && lane.fallbacks.length === prev.length + 1) {
				pendingFallbackOpRef.current = null;
				return [...prev, nextFallbackIdRef.current++];
			}
			if (pendingOp?.kind === "remove" && lane.fallbacks.length === prev.length - 1) {
				pendingFallbackOpRef.current = null;
				return prev.filter((_, i) => i !== pendingOp.index);
			}
			if (prev.length > lane.fallbacks.length) return prev.slice(0, lane.fallbacks.length);
			const next = [...prev];
			while (next.length < lane.fallbacks.length) {
				next.push(nextFallbackIdRef.current++);
			}
			return next;
		});
	}, [lane.fallbacks.length]);

	const shownTools = draftTools ?? toolsString;
	const shownPrompt = draftPrompt ?? lane.prompt;
	const dirty =
		(draftTools !== undefined && draftTools !== toolsString) ||
		(draftPrompt !== undefined && draftPrompt !== lane.prompt);
	const parsedTools = parseTools(shownTools);
	const validationErrorKey = getLaneValidationError(parsedTools, shownPrompt);
	const validationError = validationErrorKey !== undefined ? t(validationErrorKey) : undefined;
	const pickersEnabled = canEdit && !pending;

	const saveDetails = async () => {
		if (!canEdit || !dirty || pending || validationError !== undefined) return;
		const ok = await onUpdate({ tools: parsedTools, prompt: shownPrompt.trim() });
		if (ok !== false) {
			onDraftChange("tools", undefined);
			onDraftChange("prompt", undefined);
		}
	};

	const addFallback = async () => {
		if (!canEdit || pending || lane.fallbacks.length >= MAX_FALLBACKS) return;
		const seed: ModelChoice | null = lane.model ?? firstOffered(models);
		if (seed === null) return;
		pendingFallbackOpRef.current = { kind: "add" };
		const ok = await onUpdate({ fallbacks: [...lane.fallbacks, seed] });
		if (pendingFallbackOpRef.current !== null) {
			pendingFallbackOpRef.current = null;
			if (ok !== false) {
				setFallbackIds((prev) => [...prev, nextFallbackIdRef.current++]);
			}
		}
	};

	const updateFallback = (index: number, next: ModelChoice) => {
		if (!canEdit || pending) return;
		const copy = [...lane.fallbacks];
		copy[index] = next;
		void onUpdate({ fallbacks: copy });
	};

	const removeFallback = async (index: number) => {
		if (!canEdit || pending) return;
		pendingFallbackOpRef.current = { kind: "remove", index };
		const ok = await onUpdate({ fallbacks: lane.fallbacks.filter((_, i) => i !== index) });
		if (pendingFallbackOpRef.current !== null) {
			pendingFallbackOpRef.current = null;
			if (ok !== false) {
				setFallbackIds((prev) => prev.filter((_, i) => i !== index));
			}
		}
	};

	return (
		<Stack align="stretch" gap="small" data-lane={laneId}>
			<RowList>
				<ModelPicker
					variant="rows"
					models={models}
					value={lane.model}
					addProvidersAt={workspace}
					onChange={pickersEnabled ? (choice) => void onUpdate({ model: choice }) : undefined}
					onNone={pickersEnabled ? () => void onUpdate({ model: null }) : undefined}
				/>
			</RowList>
			<div className={styles.fallbackBox}>
				<div className={styles.fallbackHead}>
					<span>
						{t("laneFallbacks")} ({lane.fallbacks.length}/{MAX_FALLBACKS})
					</span>
					{canEdit && lane.fallbacks.length < MAX_FALLBACKS ? (
						<Button
							hierarchy="tertiary"
							disabled={pending || (lane.model === null && firstOffered(models) === null)}
							onClick={() => void addFallback()}
						>
							{t("laneAddFallback")}
						</Button>
					) : null}
				</div>
				{lane.fallbacks.map((fb, index) => {
					const rowId = fallbackIds[index] ?? -(index + 1);
					return (
						<Stack key={rowId} align="stretch" gap="xSmall" data-fallback-row={rowId}>
							<RowList>
								<ModelPicker
									variant="rows"
									models={models}
									value={fb}
									addProvidersAt={workspace}
									onChange={pickersEnabled ? (choice) => updateFallback(index, choice) : undefined}
								/>
							</RowList>
							{canEdit ? (
								<Stack align="end">
									<Button hierarchy="tertiary" disabled={pending} onClick={() => void removeFallback(index)}>
										{t("laneRemoveFallback")}
									</Button>
								</Stack>
							) : null}
						</Stack>
					);
				})}
			</div>
			<Field.Root className={styles.field}>
				<Field.Label>{t("laneTools")}</Field.Label>
				<Input
					disabled={!canEdit || pending}
					value={shownTools}
					onBlur={autoApplyDetails ? () => void saveDetails() : undefined}
					onChange={(event) => {
						const next = event.currentTarget.value;
						onDraftChange("tools", next === toolsString ? undefined : next);
					}}
				/>
			</Field.Root>
			<Field.Root className={styles.field}>
				<FieldLabelWithCount label={t("lanePrompt")} length={shownPrompt.length} max={MAX_LANE_PROMPT_LENGTH} />
				<TextArea
					disabled={!canEdit || pending}
					maxLength={MAX_LANE_PROMPT_LENGTH}
					rows={4}
					value={shownPrompt}
					onBlur={autoApplyDetails ? () => void saveDetails() : undefined}
					onValueChange={(value: string) => onDraftChange("prompt", value === lane.prompt ? undefined : value)}
				/>
			</Field.Root>
			{canEdit && dirty ? (
				<Stack direction="row" align="center" gap="small">
					<Button disabled={validationError !== undefined} pending={pending} onClick={() => void saveDetails()}>
						{t("save")}
					</Button>
				</Stack>
			) : null}
			<ErrorLine text={validationError ?? error} />
		</Stack>
	);
}
