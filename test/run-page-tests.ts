// Runs component page tests (*.test.tsx) from a staged plugin directory without node_modules.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { stagePlugin } from "./stage-plugin.ts";

const staged = stagePlugin({ includePageTests: true });
try {
	const testDir = join(staged.dir, "test");
	const testFiles = readdirSync(testDir)
		.filter((name) => name.endsWith(".test.tsx"))
		.map((name) => join(testDir, name));
	const result = spawnSync(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			...testFiles,
		],
		{ stdio: "inherit" },
	);
	if (result.error) throw result.error;
	process.exitCode = result.status ?? 1;
} finally {
	staged.cleanup();
}
