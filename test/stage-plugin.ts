// Stages plugin source files into a temporary directory without node_modules so @earendil-works/chord
// resolves @earendil-works/pi-roam/* through host APIs instead of rejecting node_modules inside the plugin root.
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const INCLUDED_FILES = new Set(["plugin.json", "package.json"]);
const INCLUDED_EXTENSIONS = new Set([".ts", ".tsx", ".css"]);

export type StagedPlugin = {
	readonly dir: string;
	readonly cleanup: () => void;
};

export function stagePlugin(options?: { readonly includePageTests?: boolean }): StagedPlugin {
	const dir = mkdtempSync(join(tmpdir(), "oh-my-roam-test-"));
	for (const entry of readdirSync(REPO_ROOT, { withFileTypes: true })) {
		if (!entry.isFile()) continue;
		if (INCLUDED_FILES.has(entry.name) || INCLUDED_EXTENSIONS.has(extname(entry.name))) {
			copyFileSync(join(REPO_ROOT, entry.name), join(dir, entry.name));
		}
	}
	if (options?.includePageTests) {
		const testSrcDir = join(REPO_ROOT, "test");
		const testDstDir = join(dir, "test");
		mkdirSync(testDstDir, { recursive: true });
		for (const entry of readdirSync(testSrcDir, { withFileTypes: true })) {
			if (!entry.isFile() || !entry.name.endsWith(".test.tsx")) continue;
			copyFileSync(join(testSrcDir, entry.name), join(testDstDir, entry.name));
		}
	}
	return {
		dir,
		cleanup: () => rmSync(dir, { recursive: true, force: true }),
	};
}
