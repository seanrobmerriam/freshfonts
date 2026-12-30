import { adminAuthFromEnv } from "./auth/admin.ts";
import {
	assetStorage,
	createLocalStorage,
	localRoot,
} from "./storage.server.ts";

/**
 * Adding icons is turned on when `ADMIN_TOKEN` is set. Returns why icons added
 * on this server would fail or be lost, or `null` when adding is off or safe.
 * `root` replaces the local icon folder in tests.
 */
export async function iconWriteProblemAtStartup(
	options: { root?: string } = {},
): Promise<string | null> {
	if (!adminAuthFromEnv().configured) return null;
	try {
		const storage = assetStorage("icons");
		return await (storage.kind === "local" && options.root
			? createLocalStorage(options.root)
			: storage
		).writeProblem();
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

/** Logs a loud error at server start when adding icons cannot work here. */
export async function checkIconStorageAtStartup(): Promise<void> {
	const problem = await iconWriteProblemAtStartup();
	if (!problem) return;
	console.error(
		[
			"",
			"=".repeat(72),
			"freshfonts: adding icons is turned on (ADMIN_TOKEN is set) but icon",
			`storage cannot keep new icons (ICON_STORAGE=${process.env.ICON_STORAGE ?? "local"}, folder ${localRoot("icons")}).`,
			problem,
			"Icon adds will be refused with this message until it is fixed.",
			"=".repeat(72),
			"",
		].join("\n"),
	);
}
