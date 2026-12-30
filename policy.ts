// Pure policy helpers for Oh My Roam: shell classifier, beforeTool guard, lane resolver, and prompt builder.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	type ContractPreset,
	type EnforcementLevel,
	LANE_IDS,
	type LaneId,
	type ModelPolicy,
	type OhMyRoamValue,
} from "./contract.ts";

const READ_ONLY_SIMPLE = new Set([
	"ls",
	"pwd",
	"cat",
	"head",
	"tail",
	"wc",
	"stat",
	"file",
	"which",
	"rg",
	"grep",
	"egrep",
	"fgrep",
	"tree",
	"du",
	"df",
	"free",
	"realpath",
	"dirname",
	"basename",
	"sort",
	"uniq",
	"cut",
	"tr",
	"echo",
	"printf",
	"lsof",
	"jq",
	"diff",
	"nl",
	"true",
	"false",
]);

const READ_ONLY_TERMINAL_TOOLS = new Set([
	"pi__terminals__tools__list",
	"pi__terminals__tools__read",
	"pi__terminals__tools__capture",
]);

const GIT_TAG_BOOL_FLAGS = new Set([
	"-l",
	"--list",
	"-v",
	"--verify",
	"--color",
	"--no-color",
	"--column",
	"--no-column",
	"--merged",
	"--no-merged",
	"-i",
	"--ignore-case",
]);
const GIT_TAG_VALUE_FLAGS = new Set(["--sort", "--format", "--points-at", "--contains", "--no-contains", "-n"]);
const GIT_TAG_OPT_VALUE_FLAGS = new Set(["--merged", "--no-merged"]);
const GIT_TAG_EQ_PREFIXES = [
	"--sort=",
	"--format=",
	"--points-at=",
	"--color=",
	"--merged=",
	"--no-merged=",
	"--contains=",
	"--no-contains=",
	"--column=",
];

const DATE_VALUE_FLAGS = new Set(["-d", "--date", "-r", "--reference", "-f", "--file"]);
const DATE_EQ_PREFIXES = ["--date=", "--reference=", "--file=", "--iso-8601=", "--rfc-3339="];
const DATE_BOOL_FLAGS = new Set(["-u", "--utc", "--universal", "-R", "--rfc-email", "-I", "--iso-8601", "--debug"]);

const LANE_PREFIX_LIST = LANE_IDS.map((id) => `${id}-*`).join(", ");

const READ_ONLY_GIT_SUB = new Set([
	"status",
	"diff",
	"log",
	"show",
	"rev-parse",
	"ls-files",
	"ls-tree",
	"describe",
	"blame",
	"shortlog",
	"cat-file",
	"grep",
]);

const ALLOWED_BIN_PREFIXES = ["/bin/", "/usr/bin/", "/usr/local/bin/", "/opt/homebrew/bin/", "/usr/sbin/"];
const MUTATING_FIND_FLAGS = new Set([
	"-delete",
	"-exec",
	"-execdir",
	"-ok",
	"-okdir",
	"-fprint",
	"-fprint0",
	"-fprintf",
	"-fls",
]);
const DANGEROUS_ENV_EXACT = new Set([
	"PATH",
	"IFS",
	"ENV",
	"BASH_ENV",
	"LESSOPEN",
	"RIPGREP_CONFIG_PATH",
	"PAGER",
	"EDITOR",
	"VISUAL",
]);
const DANGEROUS_ENV_PREFIXES = ["LD_", "DYLD_", "GIT_"];
const GIT_BRANCH_BOOL_FLAGS = new Set([
	"-a",
	"--all",
	"-r",
	"--remotes",
	"-l",
	"--list",
	"-v",
	"-vv",
	"--verbose",
	"--show-current",
	"--color",
	"--no-color",
	"--abbrev",
	"--no-abbrev",
	"--column",
	"--no-column",
	"--merged",
	"--no-merged",
	"-i",
	"--ignore-case",
]);
const GIT_BRANCH_VALUE_FLAGS = new Set(["--sort", "--format", "--points-at", "--contains", "--no-contains"]);
const GIT_BRANCH_OPT_VALUE_FLAGS = new Set(["--merged", "--no-merged"]);
const GIT_BRANCH_EQ_PREFIXES = [
	"--sort=",
	"--format=",
	"--points-at=",
	"--color=",
	"--merged=",
	"--no-merged=",
	"--contains=",
	"--no-contains=",
	"--abbrev=",
	"--column=",
];

function extractEnvVarName(tok: string): string | null {
	const match = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(tok);
	return match ? match[1]! : null;
}

function isDangerousEnvVar(name: string): boolean {
	if (DANGEROUS_ENV_EXACT.has(name)) return true;
	return DANGEROUS_ENV_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function unwrapLeadingAssignments(tokens: string[]): string[] | null {
	let i = 0;
	while (i < tokens.length) {
		const varName = extractEnvVarName(tokens[i] ?? "");
		if (varName === null) break;
		if (isDangerousEnvVar(varName)) return null;
		i += 1;
	}
	const rest = tokens.slice(i);
	return rest.length > 0 ? rest : null;
}

function unwrapEnv(tokens: string[], depth = 0): string[] | null {
	if (depth > 16) return null;
	let i = 1;
	while (i < tokens.length) {
		const tok = tokens[i] ?? "";
		if (tok === "--") {
			i += 1;
			break;
		}
		if (tok === "-i" || tok === "--ignore-environment") {
			i += 1;
			continue;
		}
		if (tok === "-u" || tok === "--unset" || tok === "-C" || tok === "--chdir") {
			i += 2;
			continue;
		}
		if (tok.startsWith("--unset=") || tok.startsWith("--chdir=")) {
			i += 1;
			continue;
		}
		if (tok.startsWith("-")) return null;
		const varName = extractEnvVarName(tok);
		if (varName !== null) {
			if (isDangerousEnvVar(varName)) return null;
			i += 1;
			continue;
		}
		break;
	}
	const rest = tokens.slice(i);
	if (rest.length === 0) return null;
	if (normalizeProgram(rest[0]!) === "env") return unwrapEnv(rest, depth + 1);
	return rest;
}

function normalizeProgram(cmd: string): string | null {
	if (!cmd.includes("/")) return cmd;
	for (const prefix of ALLOWED_BIN_PREFIXES) {
		if (cmd.startsWith(prefix)) {
			const rest = cmd.slice(prefix.length);
			if (rest.length > 0 && !rest.includes("/")) return rest;
		}
	}
	return null;
}

function matchDevNullTarget(input: string, start: number): number | null {
	const candidates = ["/dev/null", '"/dev/null"', "'/dev/null'"];
	for (const candidate of candidates) {
		if (input.startsWith(candidate, start)) {
			const after = start + candidate.length;
			if (after >= input.length || /[\s;|&]/.test(input[after]!)) return after;
		}
	}
	return null;
}

function parseShellSegments(input: string): string[][] | null {
	const segments: string[][] = [];
	let currentTokens: string[] = [];
	let current = "";
	let hasToken = false;
	let quote: "'" | '"' | null = null;
	const n = input.length;

	const flushToken = () => {
		if (hasToken) {
			currentTokens.push(current);
			current = "";
			hasToken = false;
		}
	};

	const flushSegment = (allowEmpty: boolean): boolean => {
		flushToken();
		if (currentTokens.length === 0) return allowEmpty;
		segments.push(currentTokens);
		currentTokens = [];
		return true;
	};

	let i = 0;
	while (i < n) {
		const ch = input[i]!;

		if (quote === "'") {
			if (ch === "'") {
				quote = null;
			} else {
				current += ch;
			}
			i += 1;
			continue;
		}

		if (quote === '"') {
			if (ch === "\\") {
				if (i + 1 >= n) return null;
				const next = input[i + 1]!;
				if (next === '"' || next === "\\" || next === "$" || next === "`") {
					current += next;
					i += 2;
				} else {
					current += ch;
					i += 1;
				}
				continue;
			}
			if (ch === '"') {
				quote = null;
				i += 1;
				continue;
			}
			if (ch === "`" || (ch === "$" && (input[i + 1] === "(" || input[i + 1] === "{"))) {
				return null;
			}
			current += ch;
			i += 1;
			continue;
		}

		if (ch === "\\") {
			if (i + 1 >= n) return null;
			current += input[i + 1]!;
			hasToken = true;
			i += 2;
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			hasToken = true;
			i += 1;
			continue;
		}
		if (ch === "`" || (ch === "$" && (input[i + 1] === "(" || input[i + 1] === "{"))) {
			return null;
		}
		if (ch === " " || ch === "\t") {
			flushToken();
			i += 1;
			continue;
		}
		if (ch === "\n" || ch === "\r") {
			flushSegment(true);
			i += 1;
			continue;
		}
		if (ch === "#" && !hasToken) {
			while (i < n && input[i] !== "\n" && input[i] !== "\r") i += 1;
			continue;
		}
		if (ch === ";") {
			if (!flushSegment(false)) return null;
			i += 1;
			continue;
		}
		if (ch === "|") {
			if (!flushSegment(false)) return null;
			i += input[i + 1] === "|" ? 2 : 1;
			let j = i;
			while (j < n && (input[j] === " " || input[j] === "\t")) j += 1;
			if (j >= n) return null;
			continue;
		}
		if (ch === "&") {
			if (input[i + 1] === "&") {
				if (!flushSegment(false)) return null;
				i += 2;
				let j = i;
				while (j < n && (input[j] === " " || input[j] === "\t")) j += 1;
				if (j >= n) return null;
				continue;
			}
			if (input[i + 1] === ">") {
				flushToken();
				let j = i + (input[i + 2] === ">" ? 3 : 2);
				while (j < n && (input[j] === " " || input[j] === "\t")) j += 1;
				const after = matchDevNullTarget(input, j);
				if (after !== null) {
					i = after;
					continue;
				}
				return null;
			}
			return null;
		}
		if (ch === "<") {
			if (input[i + 1] === "(" || input[i + 1] === "<" || input[i + 1] === "&" || input[i + 1] === ">") {
				return null;
			}
			const isFdPrefix = hasToken && /^[0-9]+$/.test(current);
			if (isFdPrefix) {
				current = "";
				hasToken = false;
			} else {
				flushToken();
			}
			let j = i + 1;
			while (j < n && (input[j] === " " || input[j] === "\t")) j += 1;
			let hasTarget = false;
			let targetQuote: "'" | '"' | null = null;
			while (j < n) {
				const tc = input[j]!;
				if (targetQuote === "'") {
					if (tc === "'") targetQuote = null;
					j += 1;
					continue;
				}
				if (targetQuote === '"') {
					if (tc === "\\") {
						if (j + 1 >= n) return null;
						const next = input[j + 1]!;
						j += next === '"' || next === "\\" || next === "$" || next === "`" ? 2 : 1;
						continue;
					}
					if (tc === '"') {
						targetQuote = null;
						j += 1;
						continue;
					}
					if (tc === "`" || (tc === "$" && (input[j + 1] === "(" || input[j + 1] === "{"))) {
						return null;
					}
					j += 1;
					continue;
				}
				if (tc === " " || tc === "\t" || tc === ";" || tc === "|" || tc === "&" || tc === "<" || tc === ">") {
					break;
				}
				if (tc === "`" || (tc === "$" && (input[j + 1] === "(" || input[j + 1] === "{"))) {
					return null;
				}
				if (tc === "\\") {
					if (j + 1 >= n) return null;
					hasTarget = true;
					j += 2;
					continue;
				}
				if (tc === "'" || tc === '"') {
					targetQuote = tc;
					hasTarget = true;
					j += 1;
					continue;
				}
				hasTarget = true;
				j += 1;
			}
			if (targetQuote !== null || !hasTarget) return null;
			i = j;
			continue;
		}
		if (ch === ">") {
			if (input[i + 1] === "(") return null;
			const isFdPrefix = hasToken && /^[0-9]+$/.test(current);
			if (isFdPrefix) {
				current = "";
				hasToken = false;
			} else {
				flushToken();
			}
			const isAppend = input[i + 1] === ">";
			let j = i + (isAppend ? 2 : 1);
			if (!isAppend && input[j] === "&") {
				j += 1;
				if (input[j] === "-") {
					j += 1;
					if (j < n && !/[\s;|&]/.test(input[j]!)) return null;
					i = j;
					continue;
				}
				const fdStart = j;
				while (j < n && /[0-9]/.test(input[j]!)) j += 1;
				if (j > fdStart && (j >= n || /[\s;|&]/.test(input[j]!))) {
					i = j;
					continue;
				}
				return null;
			}
			while (j < n && (input[j] === " " || input[j] === "\t")) j += 1;
			const after = matchDevNullTarget(input, j);
			if (after !== null) {
				i = after;
				continue;
			}
			return null;
		}
		current += ch;
		hasToken = true;
		i += 1;
	}

	if (quote !== null) return null;
	flushSegment(true);
	return segments.length > 0 ? segments : null;
}

function hasMutatingSedScript(script: string): boolean {
	let i = 0;
	const n = script.length;
	const skipDelimited = (delim: string, count: number) => {
		for (let c = 0; c < count; c += 1) {
			let inBracket = false;
			let bracketStart = -1;
			while (i < n) {
				const ch = script[i]!;
				i += 1;
				if (inBracket) {
					if (ch === "^" && i === bracketStart + 1) {
						bracketStart = i;
						continue;
					}
					if (ch === "]" && i > bracketStart + 1) {
						inBracket = false;
					}
					continue;
				}
				if (ch === "\\") {
					if (i < n) i += 1;
					continue;
				}
				if (ch === "[") {
					inBracket = true;
					bracketStart = i;
					continue;
				}
				if (ch === delim) break;
			}
		}
	};
	while (i < n) {
		while (i < n && /[\s;{}!,0-9$+]/.test(script[i]!)) i += 1;
		if (i >= n) break;
		const ch = script[i]!;
		if (ch === "#") {
			while (i < n && script[i] !== "\n") i += 1;
			continue;
		}
		if (ch === "/") {
			i += 1;
			skipDelimited("/", 1);
			while (i < n && /[IMim]/.test(script[i]!)) i += 1;
			continue;
		}
		if (ch === "\\" && i + 1 < n) {
			const delim = script[i + 1]!;
			i += 2;
			skipDelimited(delim, 1);
			continue;
		}
		if (ch === "w" || ch === "W" || ch === "e") return true;
		i += 1;
		if (ch === "s") {
			if (i >= n) break;
			const delim = script[i]!;
			i += 1;
			skipDelimited(delim, 2);
			while (i < n && script[i] !== ";" && script[i] !== "}" && script[i] !== "\n") {
				const flag = script[i]!;
				if (flag === "w" || flag === "W" || flag === "e") return true;
				i += 1;
			}
			continue;
		}
		if (ch === "y") {
			if (i >= n) break;
			const delim = script[i]!;
			i += 1;
			skipDelimited(delim, 2);
			continue;
		}
		if (ch === "b" || ch === "t" || ch === "T" || ch === ":") {
			while (i < n && script[i] !== ";" && script[i] !== "}" && script[i] !== "\n") i += 1;
			continue;
		}
		if (ch === "a" || ch === "i" || ch === "c" || ch === "r" || ch === "R") {
			while (i < n && script[i] !== "\n") i += 1;
		}
	}
	return false;
}

function isReadOnlySed(args: string[]): boolean {
	const scripts: string[] = [];
	let sawExplicitExpr = false;
	let endOfOpts = false;
	for (let i = 0; i < args.length; i += 1) {
		const tok = args[i] ?? "";
		if (!endOfOpts && tok === "--") {
			endOfOpts = true;
			continue;
		}
		if (!endOfOpts && tok.startsWith("-") && tok.length > 1) {
			if (tok.startsWith("--")) {
				const eqIdx = tok.indexOf("=");
				const optName = eqIdx === -1 ? tok : tok.slice(0, eqIdx);
				// Reject GNU sed abbreviated forms of --in-place and --file (e.g. --in-p, --in-pl, --fi).
				if (optName.length >= 3 && ("--in-place".startsWith(optName) || "--file".startsWith(optName))) return false;
				if (optName.length >= 3 && "--expression".startsWith(optName)) {
					sawExplicitExpr = true;
					if (eqIdx !== -1) {
						scripts.push(tok.slice(eqIdx + 1));
					} else {
						if (i + 1 >= args.length) return false;
						scripts.push(args[i + 1]!);
						i += 1;
					}
				}
				continue;
			}
			for (let j = 1; j < tok.length; j += 1) {
				const flag = tok[j]!;
				if (flag === "i" || flag === "f") return false;
				if (flag === "e") {
					sawExplicitExpr = true;
					if (j + 1 < tok.length) {
						scripts.push(tok.slice(j + 1));
					} else {
						if (i + 1 >= args.length) return false;
						scripts.push(args[i + 1]!);
						i += 1;
					}
					break;
				}
			}
			continue;
		}
		if (!sawExplicitExpr && scripts.length === 0) {
			scripts.push(tok);
		}
	}
	return !scripts.some((script) => hasMutatingSedScript(script));
}

function isReadOnlyGitBranch(args: string[]): boolean {
	let hasListFlag = false;
	let endOfOpts = false;
	for (let i = 0; i < args.length; i += 1) {
		const tok = args[i] ?? "";
		if (!endOfOpts && tok === "--") {
			endOfOpts = true;
			continue;
		}
		if (!endOfOpts && tok.startsWith("-")) {
			if (GIT_BRANCH_EQ_PREFIXES.some((prefix) => tok.startsWith(prefix))) continue;
			if (GIT_BRANCH_VALUE_FLAGS.has(tok)) {
				if (i + 1 >= args.length) return false;
				i += 1;
				continue;
			}
			if (GIT_BRANCH_OPT_VALUE_FLAGS.has(tok)) {
				if (i + 1 < args.length && !args[i + 1]!.startsWith("-") && !hasListFlag) {
					i += 1;
				}
				continue;
			}
			if (GIT_BRANCH_BOOL_FLAGS.has(tok) || /^-[arlvi]+$/.test(tok)) {
				if (tok === "-l" || tok === "--list" || (/^-[arlvi]+$/.test(tok) && tok.includes("l"))) {
					hasListFlag = true;
				}
				continue;
			}
			return false;
		}
		if (!hasListFlag) return false;
	}
	return true;
}

function isReadOnlyDate(args: string[]): boolean {
	let endOfOpts = false;
	for (let i = 0; i < args.length; i += 1) {
		const tok = args[i] ?? "";
		if (!endOfOpts && tok === "--") {
			endOfOpts = true;
			continue;
		}
		if (!endOfOpts && tok.startsWith("-") && tok.length > 1) {
			if (tok === "-s" || tok.startsWith("-s") || (tok.startsWith("--") && "--set".startsWith(tok.split("=")[0]!))) {
				return false;
			}
			if (DATE_EQ_PREFIXES.some((prefix) => tok.startsWith(prefix))) continue;
			if (DATE_VALUE_FLAGS.has(tok)) {
				if (i + 1 >= args.length) return false;
				i += 1;
				continue;
			}
			if (DATE_BOOL_FLAGS.has(tok) || /^-[uRI]+$/.test(tok)) continue;
			return false;
		}
		// Positional operand must be a format string starting with '+'; otherwise date attempts to set system time.
		if (!tok.startsWith("+")) return false;
	}
	return true;
}

function isReadOnlyGitTag(args: string[]): boolean {
	let hasListFlag = false;
	let endOfOpts = false;
	for (let i = 0; i < args.length; i += 1) {
		const tok = args[i] ?? "";
		if (!endOfOpts && tok === "--") {
			endOfOpts = true;
			continue;
		}
		if (!endOfOpts && tok.startsWith("-")) {
			if (GIT_TAG_EQ_PREFIXES.some((prefix) => tok.startsWith(prefix))) continue;
			if (GIT_TAG_VALUE_FLAGS.has(tok)) {
				if (i + 1 >= args.length) return false;
				i += 1;
				continue;
			}
			if (GIT_TAG_OPT_VALUE_FLAGS.has(tok)) {
				if (i + 1 < args.length && !args[i + 1]!.startsWith("-") && !hasListFlag) {
					i += 1;
				}
				continue;
			}
			if (GIT_TAG_BOOL_FLAGS.has(tok) || /^-[lvi]+$/.test(tok)) {
				if (tok === "-l" || tok === "--list" || (/^-[lvi]+$/.test(tok) && tok.includes("l"))) {
					hasListFlag = true;
				}
				continue;
			}
			return false;
		}
		if (!hasListFlag) return false;
	}
	return true;
}

function isReadOnlyGitStash(args: string[]): boolean {
	if (args.length === 0) return false;
	const action = args[0]!;
	if (action !== "list" && action !== "show") return false;
	return !hasMutatingFlagBeforeDoubleDash(args.slice(1), (tok) => tok === "--output" || tok.startsWith("--output="));
}

function isReadOnlyGitRemote(args: string[]): boolean {
	if (args.length === 0) return true;
	const first = args[0]!;
	if (first === "-v" || first === "--verbose") return args.length === 1;
	return first === "show" || first === "get-url";
}

function hasMutatingFlagBeforeDoubleDash(args: string[], predicate: (tok: string) => boolean): boolean {
	for (const tok of args) {
		if (tok === "--") break;
		if (predicate(tok)) return true;
	}
	return false;
}

export function isReadOnlyShellCommand(raw: string): boolean {
	const trimmed = raw.trim();
	if (trimmed.length === 0) return false;
	const segments = parseShellSegments(trimmed);
	if (segments === null) return false;
	for (const rawTokens of segments) {
		const assigned = unwrapLeadingAssignments(rawTokens);
		if (assigned === null) return false;
		let tokens = assigned;
		let base = normalizeProgram(tokens[0]!);
		if (base === null) return false;
		if (base === "env") {
			const unwrapped = unwrapEnv(tokens);
			if (unwrapped === null) return false;
			tokens = unwrapped;
			base = normalizeProgram(tokens[0]!);
			if (base === null) return false;
		}
		const args = tokens.slice(1);
		if (base === "cd") continue;
		if (base === "find") {
			if (args.some((tok) => MUTATING_FIND_FLAGS.has(tok))) return false;
			continue;
		}
		if (base === "date") {
			if (!isReadOnlyDate(args)) return false;
			continue;
		}
		if (base === "sed") {
			if (!isReadOnlySed(args)) return false;
			continue;
		}
		if (base === "rg") {
			if (
				hasMutatingFlagBeforeDoubleDash(
					args,
					(tok) =>
						tok === "--pre" ||
						tok.startsWith("--pre=") ||
						tok === "--hostname-bin" ||
						tok.startsWith("--hostname-bin="),
				)
			)
				return false;
			continue;
		}
		if (base === "sort") {
			if (
				hasMutatingFlagBeforeDoubleDash(
					args,
					(tok) =>
						tok === "--output" ||
						tok.startsWith("--output=") ||
						tok === "--compress-program" ||
						tok.startsWith("--compress-program=") ||
						(tok.startsWith("-") && !tok.startsWith("--") && tok.slice(1).includes("o")),
				)
			)
				return false;
			continue;
		}
		if (base === "git") {
			let sub = "";
			let subIndex = -1;
			for (let i = 1; i < tokens.length; i += 1) {
				const tok = tokens[i] ?? "";
				if (
					tok === "-c" ||
					(tok.startsWith("-c") && tok.length > 2) ||
					tok === "--config-env" ||
					tok.startsWith("--config-env=") ||
					tok === "--exec-path" ||
					tok.startsWith("--exec-path=")
				) {
					return false;
				}
				if (tok === "-C" || tok === "--git-dir" || tok === "--work-tree") {
					i += 1;
					continue;
				}
				if (tok.startsWith("-")) continue;
				sub = tok;
				subIndex = i;
				break;
			}
			if (subIndex === -1) return false;
			const subArgs = tokens.slice(subIndex + 1);
			if (sub === "branch") {
				if (!isReadOnlyGitBranch(subArgs)) return false;
				continue;
			}
			if (sub === "tag") {
				if (!isReadOnlyGitTag(subArgs)) return false;
				continue;
			}
			if (sub === "stash") {
				if (!isReadOnlyGitStash(subArgs)) return false;
				continue;
			}
			if (sub === "remote") {
				if (!isReadOnlyGitRemote(subArgs)) return false;
				continue;
			}
			if (
				sub === "grep" &&
				hasMutatingFlagBeforeDoubleDash(
					subArgs,
					(tok) =>
						tok === "-O" ||
						tok.startsWith("-O") ||
						tok === "--open-files-in-pager" ||
						tok.startsWith("--open-files-in-pager="),
				)
			)
				return false;
			if (
				(sub === "diff" || sub === "log" || sub === "show") &&
				hasMutatingFlagBeforeDoubleDash(subArgs, (tok) => tok === "--output" || tok.startsWith("--output="))
			)
				return false;
			if (!READ_ONLY_GIT_SUB.has(sub)) return false;
			continue;
		}
		if (!READ_ONLY_SIMPLE.has(base)) return false;
	}
	return true;
}

export function isDirectWorkBlocked(
	toolName: string,
	args: Record<string, unknown>,
	config: Pick<OhMyRoamValue, "enforcement" | "contractPreset" | "allowReadCommands">,
): string | undefined {
	if (config.enforcement === "instruct") return undefined;
	if (toolName === "write" || toolName === "edit") {
		return `Oh My Roam (${config.enforcement}): direct ${toolName} is blocked on the main agent. Delegate this change to a subagent via pi__subagents__tools__spawn.`;
	}
	if (toolName === "bash") {
		const cmd = typeof args.command === "string" ? args.command : "";
		const canRead = config.allowReadCommands && config.contractPreset !== "delegate-only";
		if (canRead && isReadOnlyShellCommand(cmd)) return undefined;
		return `Oh My Roam (${config.enforcement}): direct bash command is blocked on the main agent. Delegate execution to a subagent via pi__subagents__tools__spawn.`;
	}
	if (toolName.startsWith("pi__terminals__tools__")) {
		const canRead = config.allowReadCommands && config.contractPreset !== "delegate-only";
		if (canRead && READ_ONLY_TERMINAL_TOOLS.has(toolName)) return undefined;
		return `Oh My Roam (${config.enforcement}): direct terminal tool (${toolName}) is blocked on the main agent. Delegate execution to a subagent via pi__subagents__tools__spawn.`;
	}
	if (config.enforcement === "block" && config.contractPreset === "delegate-only" && toolName === "read") {
		return "Oh My Roam (block / delegate-only): direct file reading is blocked on the main agent. Delegate discovery to a subagent via pi__subagents__tools__spawn.";
	}
	return undefined;
}

export function detectLaneFromSpawnName(name: string): LaneId | undefined {
	const lower = name.trim().toLowerCase();
	for (const lane of LANE_IDS) {
		if (
			lower === lane ||
			lower.startsWith(`${lane}-`) ||
			lower.startsWith(`${lane}_`) ||
			lower.startsWith(`${lane} `)
		) {
			return lane;
		}
	}
	return undefined;
}

function isModelChoice(value: unknown): value is ModelChoice {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const rec = value as Record<string, unknown>;
	return typeof rec.provider === "string" && typeof rec.model === "string" && typeof rec.thinking === "string";
}

function sameModel(a: ModelChoice, b: ModelChoice): boolean {
	return a.provider === b.provider && a.model === b.model && a.thinking === b.thinking;
}

export function isSpawnModelBlocked(
	args: Record<string, unknown>,
	config: Pick<OhMyRoamValue, "modelPolicy" | "lanes">,
): string | undefined {
	if (config.modelPolicy !== "pinned") return undefined;
	const rawName = typeof args.name === "string" ? args.name.trim() : "";
	const lane = detectLaneFromSpawnName(rawName);
	if (lane === undefined) {
		return `Oh My Roam (pinned): subagent name "${rawName || "(missing)"}" must use a configured lane prefix (${LANE_PREFIX_LIST}). Call binho__oh_my_roam__config__resolve({ lane }) and pass its model.`;
	}
	const laneCfg = config.lanes[lane];
	const allowed: ModelChoice[] = [...(laneCfg.model !== null ? [laneCfg.model] : []), ...laneCfg.fallbacks];
	if (allowed.length === 0) return undefined;
	const reqModel: unknown = args.model;
	if (reqModel === undefined || reqModel === null) {
		if (laneCfg.model === null) return undefined;
		return `Oh My Roam (pinned): lane "${lane}" requires model ${laneCfg.model.model} (${laneCfg.model.thinking}). Call binho__oh_my_roam__config__resolve({ lane: "${lane}" }) and pass its model.`;
	}
	if (!isModelChoice(reqModel) || !allowed.some((choice) => sameModel(choice, reqModel))) {
		return `Oh My Roam (pinned): lane "${lane}" only permits its configured primary/fallback models (${allowed.map((m) => m.model).join(", ")}).`;
	}
	return undefined;
}

export type ResolvedLane = {
	readonly lane: LaneId;
	readonly model: ModelChoice | null;
	fallbacks: ModelChoice[];
	tools: string[] | null;
	readonly prompt: string;
	readonly modelPolicy: ModelPolicy;
};

export function resolveLaneConfig(lane: LaneId, config: OhMyRoamValue): ResolvedLane {
	const entry = config.lanes[lane];
	return {
		lane,
		model: entry.model,
		fallbacks: [...entry.fallbacks],
		tools: entry.tools.length > 0 ? [...entry.tools] : null,
		prompt: entry.prompt,
		modelPolicy: config.modelPolicy,
	};
}

function formatModelShort(choice: ModelChoice | null): string {
	return choice === null ? "inherit" : `${choice.model} (${choice.thinking})`;
}

export function buildOhMyRoamPrompt(config: OhMyRoamValue): string {
	const canReadShell = config.allowReadCommands && config.contractPreset !== "delegate-only";
	const watching: Record<EnforcementLevel, string> = {
		instruct: "Standing contract only; tool calls are not blocked.",
		guard: "Direct write, edit, and mutating bash calls on the main agent are blocked; delegate them to subagents.",
		block: canReadShell
			? "Strict mode: direct write, edit, and mutating bash calls on the main agent are blocked immediately; only read-only shell inspection is allowed."
			: "Strict mode: direct work on the main agent is blocked immediately. Every deliverable and command must go to subagents.",
	};
	const presetGuidance: Record<ContractPreset, string> = {
		standard:
			"Delegate implementation and command execution to subagents via pi__subagents__tools__spawn, review their results, and run an @oracle verification subagent when a report is not conclusive.",
		"review-heavy":
			"Delegate every unit of work to a subagent, then spawn an independent @oracle verification subagent to verify tests, diffs, and claims before reporting done.",
		"delegate-only":
			"Delegate discovery, reading, implementation, and verification to subagents. Do not run shell commands or produce deliverables directly on the main agent.",
	};
	const readPolicy = canReadShell
		? "Read-only shell inspection (ls, rg, git status, git diff, git log) is allowed for routing and review."
		: "Shell commands are disallowed on the main agent; delegate inspection to an @explorer subagent.";
	const modelPolicyLine =
		config.modelPolicy === "pinned"
			? "Pinned: call binho__oh_my_roam__config__resolve({ lane }) and pass its model/tools to pi__subagents__tools__spawn (use fallbacks in order on error/rate-limit)."
			: "Flexible: lane models are recommended defaults; you may override when justified.";
	const laneLines = LANE_IDS.map((id) => {
		const lane = config.lanes[id];
		const fb = lane.fallbacks.length > 0 ? ` | fallbacks: ${lane.fallbacks.map((m) => m.model).join(", ")}` : "";
		const toolsText = lane.tools.length > 0 ? lane.tools.join(", ") : "inherit";
		return `- **${id}**: model=${formatModelShort(lane.model)}${fb} | tools=${toolsText}`;
	});
	const lines = [
		"# OH MY ROAM — ORCHESTRATOR MODE IS ON",
		"",
		"You are the **Orchestrator** on the main conversation. Keep planning, coordination, delegation, review, and final reporting here. Send every unit of actual work (code edits, file creation, builds, tests, installs) to specialist subagents via pi__subagents__tools__spawn (name subagents with their lane prefix, e.g. explorer-1, fixer-ui, oracle-review; prefer async/fire-and-forget spawns—omit wait/once and let subagents report back as messages—for long-running or multi-step tasks to avoid codemode script timeouts, reserving wait: true/once: true only for short bounded checks; use schema for structured outputs; run disjoint scopes in parallel).",
		"",
		`- Enforcement: ${config.enforcement} — ${watching[config.enforcement]}`,
		`- Preset: ${config.contractPreset} — ${presetGuidance[config.contractPreset]}`,
		`- Model policy: ${modelPolicyLine}`,
		`- Shell policy: ${readPolicy}`,
		"",
		"## Configured Lanes",
		...laneLines,
		"",
		"Use binho__oh_my_roam__config__lanes({}) or binho__oh_my_roam__config__resolve({ lane }) in Code Mode to fetch exact ModelChoice objects, fallback chains, tool allowlists, and role prompts before spawning.",
	];
	const extra = config.extraRules.trim();
	if (extra.length > 0) {
		lines.push("", "## Project / Session Rules", extra);
	}
	return lines.join("\n");
}
