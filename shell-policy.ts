// Read-only shell command parser and classifier for Oh My Roam.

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
]);

const GIT_TAG_BOOL_FLAGS = new Set([
	"-l",
	"--list",
	"--color",
	"--no-color",
	"--column",
	"--no-column",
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

function consumeDevNullRedirect(input: string, index: number): number | null {
	let j = index;
	while (j < input.length && (input[j] === " " || input[j] === "\t")) j += 1;
	return matchDevNullTarget(input, j);
}

function isUnsafeDoubleQuotedChar(input: string, index: number): boolean {
	const ch = input[index];
	return ch === "`" || (ch === "$" && (input[index + 1] === "(" || input[index + 1] === "{"));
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
			if (isUnsafeDoubleQuotedChar(input, i)) {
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
				const after = consumeDevNullRedirect(input, i + (input[i + 2] === ">" ? 3 : 2));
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
					if (isUnsafeDoubleQuotedChar(input, j)) {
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
			const after = consumeDevNullRedirect(input, j);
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

type ReadOnlyFlagScanSpec = {
	readonly eqPrefixes: readonly string[];
	readonly valueFlags: ReadonlySet<string>;
	readonly boolFlags: ReadonlySet<string>;
	readonly shortClusterPattern: RegExp;
	readonly onFlag?: (tok: string, nextTok: string | undefined) => "reject" | "consume" | "consume-next" | "unhandled";
	readonly onBoolFlag?: (tok: string, isShortCluster: boolean) => void;
	readonly onPositional: (tok: string) => boolean;
};

function scanReadOnlyFlags(args: string[], spec: ReadOnlyFlagScanSpec): boolean {
	let endOfOpts = false;
	for (let i = 0; i < args.length; i += 1) {
		const tok = args[i] ?? "";
		if (!endOfOpts && tok === "--") {
			endOfOpts = true;
			continue;
		}
		if (!endOfOpts && tok.startsWith("-")) {
			if (spec.onFlag !== undefined) {
				const handled = spec.onFlag(tok, args[i + 1]);
				if (handled === "reject") return false;
				if (handled === "consume") continue;
				if (handled === "consume-next") {
					i += 1;
					continue;
				}
			}
			if (spec.eqPrefixes.some((prefix) => tok.startsWith(prefix))) continue;
			if (spec.valueFlags.has(tok)) {
				if (i + 1 >= args.length) return false;
				i += 1;
				continue;
			}
			const isShortCluster = spec.shortClusterPattern.test(tok);
			if (spec.boolFlags.has(tok) || isShortCluster) {
				spec.onBoolFlag?.(tok, isShortCluster);
				continue;
			}
			return false;
		}
		if (!spec.onPositional(tok)) return false;
	}
	return true;
}

type GitListSubcommandSpec = {
	readonly eqPrefixes: readonly string[];
	readonly valueFlags: ReadonlySet<string>;
	readonly optValueFlags: ReadonlySet<string>;
	readonly boolFlags: ReadonlySet<string>;
	readonly shortClusterPattern: RegExp;
	readonly requireListFlag: boolean;
};

function isReadOnlyGitListSubcommand(args: string[], spec: GitListSubcommandSpec): boolean {
	let hasListFlag = false;
	const ok = scanReadOnlyFlags(args, {
		eqPrefixes: spec.eqPrefixes,
		valueFlags: spec.valueFlags,
		boolFlags: spec.boolFlags,
		shortClusterPattern: spec.shortClusterPattern,
		onFlag: (tok, nextTok) => {
			if (!spec.optValueFlags.has(tok)) return "unhandled";
			return nextTok !== undefined && !nextTok.startsWith("-") && !hasListFlag ? "consume-next" : "consume";
		},
		onBoolFlag: (tok, isShortCluster) => {
			if (tok === "-l" || tok === "--list" || (isShortCluster && tok.includes("l"))) {
				hasListFlag = true;
			}
		},
		onPositional: () => hasListFlag,
	});
	return ok && (spec.requireListFlag ? hasListFlag : true);
}

function isReadOnlyGitBranch(args: string[]): boolean {
	return isReadOnlyGitListSubcommand(args, {
		eqPrefixes: GIT_BRANCH_EQ_PREFIXES,
		valueFlags: GIT_BRANCH_VALUE_FLAGS,
		optValueFlags: GIT_BRANCH_OPT_VALUE_FLAGS,
		boolFlags: GIT_BRANCH_BOOL_FLAGS,
		shortClusterPattern: /^-[arlvi]+$/,
		requireListFlag: false,
	});
}

function isReadOnlyDate(args: string[]): boolean {
	return scanReadOnlyFlags(args, {
		eqPrefixes: DATE_EQ_PREFIXES,
		valueFlags: DATE_VALUE_FLAGS,
		boolFlags: DATE_BOOL_FLAGS,
		shortClusterPattern: /^-[uRI]+$/,
		onFlag: (tok) =>
			tok === "-s" || tok.startsWith("-s") || (tok.startsWith("--") && "--set".startsWith(tok.split("=")[0]!))
				? "reject"
				: "unhandled",
		// Positional operand must be a format string starting with '+'; otherwise date attempts to set system time.
		onPositional: (tok) => tok.startsWith("+"),
	});
}

function isReadOnlyGitTag(args: string[]): boolean {
	return isReadOnlyGitListSubcommand(args, {
		eqPrefixes: GIT_TAG_EQ_PREFIXES,
		valueFlags: GIT_TAG_VALUE_FLAGS,
		optValueFlags: GIT_TAG_OPT_VALUE_FLAGS,
		boolFlags: GIT_TAG_BOOL_FLAGS,
		shortClusterPattern: /^-[li]+$/,
		requireListFlag: true,
	});
}

function isReadOnlyGitStash(args: string[]): boolean {
	if (args.length === 0) return false;
	if (args[0] !== "list") return false;
	return !hasMutatingFlagBeforeDoubleDash(args.slice(1), (tok) => tok === "--output" || tok.startsWith("--output="));
}

function isReadOnlyGitRemote(args: string[]): boolean {
	if (args.length !== 1) return false;
	return args[0] === "-v" || args[0] === "--verbose";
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
