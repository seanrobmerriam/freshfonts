import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
	ADMIN_COOKIE,
	AdminAccessError,
	assertAdmin,
	createAdminAuth,
} from "../src/lib/auth/admin.ts";
import { createIconSearchService } from "../src/lib/icons/thesvg.server.ts";
import { createLocalStorage } from "../src/lib/storage.server.ts";

const TOKEN = "correct horse battery staple 42";

function request(pathname: string, cookie?: string): Request {
	return new Request(`https://fonts.example.com${pathname}`, {
		method: "POST",
		headers: cookie ? { cookie: `${ADMIN_COOKIE}=${cookie}` } : {},
	});
}

test("an unauthenticated addIcon call is refused before anything is written", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "freshfonts-auth-"));
	let downloads = 0;
	const service = createIconSearchService({
		storage: createLocalStorage(root),
		loadRegistry: async () => ({
			icons: [
				{
					slug: "github",
					title: "GitHub",
					aliases: [],
					categories: [],
					license: "CC0",
					variants: ["default"],
				},
			],
		}),
		runCli: async (_slug, _variant, dir) => {
			downloads++;
			await writeFile(
				path.join(dir, "github.svg"),
				'<svg xmlns="http://www.w3.org/2000/svg"></svg>',
			);
		},
	});
	// Mirrors the addIcon pipeline: requireAdmin middleware, then the handler.
	async function addIcon(req: Request, auth = createAdminAuth({ token: TOKEN })) {
		assertAdmin(req, auth);
		return service.add({ slug: "github", variant: "default" });
	}
	try {
		await assert.rejects(
			() => addIcon(request("/_serverFn/addIcon")),
			AdminAccessError,
		);
		await assert.rejects(
			() =>
				addIcon(
					request("/_serverFn/addIcon", "forged"),
				),
			AdminAccessError,
		);
		assert.equal(downloads, 0);
		assert.deepEqual(await readdir(root), []);

		const auth = createAdminAuth({ token: TOKEN });
		const session = auth.issueSession();
		assert.ok(session);
		const added = await addIcon(
			request("/_serverFn/addIcon", session.value),
			auth,
		);
		assert.equal(added.status, "added");
		assert.equal(downloads, 1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
