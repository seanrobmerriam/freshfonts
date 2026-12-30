import assert from "node:assert/strict";
import {
	chmod,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
	assetStorage,
	createLocalStorage,
	isMissingObject,
} from "../src/lib/storage.server.ts";
import { iconWriteProblemAtStartup } from "../src/lib/storage-check.server.ts";
import { getIconSets } from "../src/lib/icons/registry.ts";
import { serveIcon } from "../src/lib/icons/serve.server.ts";
import { startFakeS3, withEnv } from "./fake_s3.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const ADMIN_TOKEN = "storage-test-admin-token";

async function temporaryRoot() {
	return mkdtemp(path.join(tmpdir(), "freshfonts-storage-"));
}

test("local storage lists nested keys, skips links and reads files", async () => {
	const root = await temporaryRoot();
	try {
		await mkdir(path.join(root, "lucide/arrows"), { recursive: true });
		await writeFile(path.join(root, "lucide/search.svg"), SVG);
		await writeFile(path.join(root, "lucide/arrows/up.svg"), SVG);
		await symlink(path.join(root, "lucide"), path.join(root, "linked"), "dir");
		const storage = createLocalStorage(root);
		assert.deepEqual(await storage.list(), [
			"lucide/arrows/up.svg",
			"lucide/search.svg",
		]);
		assert.deepEqual(await storage.list("lucide/arrows/"), [
			"lucide/arrows/up.svg",
		]);
		assert.deepEqual(await storage.list("missing/"), []);
		assert.equal(
			Buffer.from(await storage.read("lucide/search.svg")).toString(),
			SVG,
		);
		await assert.rejects(storage.read("lucide/nope.svg"), isMissingObject);
		assert.equal(await storage.has("lucide/search.svg"), true);
		assert.equal(await storage.has("lucide/nope.svg"), false);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("local storage creates files once and never overwrites", async () => {
	const root = await temporaryRoot();
	try {
		const storage = createLocalStorage(root);
		assert.equal(
			await storage.write("thesvg/imported/a/default.svg", SVG, "image/svg+xml"),
			"written",
		);
		assert.equal(
			await storage.write("thesvg/imported/a/default.svg", "other"),
			"exists",
		);
		assert.equal(
			await readFile(path.join(root, "thesvg/imported/a/default.svg"), "utf8"),
			SVG,
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("storage keys cannot escape the storage root", async () => {
	const root = await temporaryRoot();
	try {
		const storage = createLocalStorage(path.join(root, "icons"));
		for (const key of ["../x.svg", "a/../../x.svg", "/etc/passwd", "a//b.svg", "a\\b.svg", ""]) {
			await assert.rejects(storage.read(key), /Invalid storage key/);
			await assert.rejects(storage.write(key, SVG), /Invalid storage key/);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

test("bucket storage lists every page under a prefix, reads, checks and writes", async () => {
	const s3 = await startFakeS3("icons");
	try {
		s3.objects.set("lucide/a.svg", { body: Buffer.from(SVG) });
		s3.objects.set("lucide/b.svg", { body: Buffer.from(SVG) });
		s3.objects.set("lucide/c.svg", { body: Buffer.from(SVG) });
		s3.objects.set("thesvg/imported/x/default.svg", { body: Buffer.from(SVG) });
		await withEnv(
			{ ...s3.env, ICON_STORAGE: "neon", NEON_ICON_BUCKET: "icons" },
			async () => {
				const storage = assetStorage("icons");
				assert.equal(storage.kind, "neon");
				assert.deepEqual(await storage.list(), [
					"lucide/a.svg",
					"lucide/b.svg",
					"lucide/c.svg",
					"thesvg/imported/x/default.svg",
				]);
				assert.deepEqual(await storage.list("thesvg/"), [
					"thesvg/imported/x/default.svg",
				]);
				assert.equal(
					Buffer.from(await storage.read("lucide/a.svg")).toString(),
					SVG,
				);
				await assert.rejects(storage.read("lucide/z.svg"), isMissingObject);
				assert.equal(await storage.has("lucide/a.svg"), true);
				assert.equal(await storage.has("lucide/z.svg"), false);
				assert.equal(
					await storage.write("thesvg/imported/y/default.svg", SVG, "image/svg+xml"),
					"written",
				);
				assert.equal(
					s3.objects.get("thesvg/imported/y/default.svg")?.contentType,
					"image/svg+xml",
				);
				assert.equal(
					await storage.write("lucide/a.svg", "replacement"),
					"exists",
				);
				assert.equal(
					s3.objects.get("lucide/a.svg")?.body.toString(),
					SVG,
				);
			},
		);
	} finally {
		await s3.close();
	}
});

test("bucket icon storage needs its bucket and the S3 settings", async () => {
	await withEnv(
		{ ICON_STORAGE: "neon", NEON_ICON_BUCKET: undefined, AWS_ENDPOINT_URL_S3: undefined },
		async () => {
			assert.throws(() => assetStorage("icons"), /NEON_ICON_BUCKET/);
		},
	);
	await withEnv({ ICON_STORAGE: "dropbox" }, async () => {
		assert.throws(() => assetStorage("icons"), /Unsupported ICON_STORAGE: dropbox/);
	});
});

test("icon collections are listed from the bucket", async () => {
	const s3 = await startFakeS3("icons");
	try {
		s3.objects.set("lucide/search.svg", { body: Buffer.from(SVG) });
		s3.objects.set("lucide/README.md", { body: Buffer.from("") });
		s3.objects.set("thesvg/imported/github/default.svg", { body: Buffer.from(SVG) });
		s3.objects.set("loose.svg", { body: Buffer.from(SVG) });
		s3.objects.set("../bad/x.svg", { body: Buffer.from(SVG) });
		await withEnv(
			{ ...s3.env, ICON_STORAGE: "neon", NEON_ICON_BUCKET: "icons" },
			async () => {
				assert.deepEqual(await getIconSets(), [
					{
						slug: "lucide",
						name: "Lucide",
						count: 1,
						icons: [{ name: "search", file: "search.svg" }],
					},
					{
						slug: "thesvg",
						name: "Thesvg",
						count: 1,
						icons: [
							{
								name: "imported/github/default",
								file: "imported/github/default.svg",
							},
						],
					},
				]);
			},
		);
	} finally {
		await s3.close();
	}
});

test("icons are served from the bucket with the same headers", async () => {
	const s3 = await startFakeS3("icons");
	try {
		s3.objects.set("lucide/search.svg", { body: Buffer.from(SVG) });
		s3.objects.set("thesvg/imported/github/default.svg", { body: Buffer.from(SVG) });
		await withEnv(
			{ ...s3.env, ICON_STORAGE: "neon", NEON_ICON_BUCKET: "icons" },
			async () => {
				const plain = await serveIcon("lucide", "search.svg");
				assert.equal(plain.status, 200);
				assert.equal(await plain.text(), SVG);
				assert.equal(
					plain.headers.get("Content-Type"),
					"image/svg+xml; charset=utf-8",
				);
				assert.equal(
					plain.headers.get("Cache-Control"),
					"public, max-age=31536000, immutable",
				);
				assert.equal(plain.headers.get("Access-Control-Allow-Origin"), "*");
				assert.equal(plain.headers.get("Content-Security-Policy"), null);
				const imported = await serveIcon("thesvg", "imported/github/default.svg");
				assert.match(
					imported.headers.get("Content-Security-Policy") ?? "",
					/^sandbox;/,
				);
				assert.equal((await serveIcon("lucide", "missing.svg")).status, 404);
				assert.equal((await serveIcon("..", "search.svg")).status, 404);
				assert.equal((await serveIcon("lucide", "../x.svg")).status, 404);
				assert.equal((await serveIcon("lucide", "search.png")).status, 404);
			},
		);
	} finally {
		await s3.close();
	}
});

test("startup check reports read-only icon storage only when adding is turned on", async () => {
	const root = await temporaryRoot();
	try {
		const options = { root };
		await withEnv({ ADMIN_TOKEN: undefined, VERCEL: "1" }, async () => {
			assert.equal(await iconWriteProblemAtStartup(options), null);
		});
		await withEnv({ ADMIN_TOKEN, VERCEL: "1", ICON_STORAGE: undefined }, async () => {
			assert.match(
				(await iconWriteProblemAtStartup(options)) ?? "",
				/ICON_STORAGE=neon/,
			);
		});
		await withEnv({ ADMIN_TOKEN, VERCEL: undefined, ICON_STORAGE: undefined }, async () => {
			assert.equal(await iconWriteProblemAtStartup(options), null);
		});
		if (process.getuid?.() !== 0) {
			await chmod(root, 0o555);
			await withEnv({ ADMIN_TOKEN, VERCEL: undefined }, async () => {
				assert.match(
					(await iconWriteProblemAtStartup(options)) ?? "",
					/not writable/,
				);
			});
			await chmod(root, 0o755);
		}
		await withEnv(
			{ ADMIN_TOKEN, ICON_STORAGE: "neon", NEON_ICON_BUCKET: undefined },
			async () => {
				assert.match(
					(await iconWriteProblemAtStartup(options)) ?? "",
					/NEON_ICON_BUCKET/,
				);
			},
		);
		await withEnv(
			{
				ADMIN_TOKEN,
				VERCEL: "1",
				ICON_STORAGE: "neon",
				NEON_ICON_BUCKET: "icons",
				AWS_ENDPOINT_URL_S3: "http://127.0.0.1:9",
				AWS_REGION: "us-east-2",
			},
			async () => {
				assert.equal(await iconWriteProblemAtStartup(options), null);
			},
		);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
