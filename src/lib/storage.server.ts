import { constants } from "node:fs";
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
	GetObjectCommand,
	HeadObjectCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	S3Client,
} from "@aws-sdk/client-s3";

/**
 * Where fonts and icons live. Keys are relative, `/`-separated paths such as
 * `inter/400.woff2` or `thesvg/imported/github/default.svg`, the same layout
 * in both backends.
 */
export interface AssetStorage {
	readonly kind: "local" | "neon";
	/** Every key under `prefix`, sorted. A missing local folder lists as empty. */
	list(prefix?: string): Promise<string[]>;
	read(key: string): Promise<Uint8Array>;
	has(key: string): Promise<boolean>;
	/** Creates the object; an existing object is never replaced. */
	write(
		key: string,
		data: Uint8Array | string,
		contentType?: string,
	): Promise<"written" | "exists">;
	/** Why writes would fail or be lost here, or `null` if they are safe. */
	writeProblem(): Promise<string | null>;
}

export type AssetKind = "fonts" | "icons";

const SETTINGS = {
	fonts: {
		storageVar: "FONT_STORAGE",
		bucketVar: "NEON_FONT_BUCKET",
		localRoot: "./assets/fonts",
	},
	icons: {
		storageVar: "ICON_STORAGE",
		bucketVar: "NEON_ICON_BUCKET",
		localRoot: "./assets/icons",
	},
} as const;

export function localRoot(kind: AssetKind): string {
	return SETTINGS[kind].localRoot;
}

/**
 * Storage chosen by `FONT_STORAGE` / `ICON_STORAGE` (`local` or `neon`).
 * Reads the environment on every call so restarts and tests see current values.
 */
export function assetStorage(
	kind: AssetKind,
	env: NodeJS.ProcessEnv = process.env,
): AssetStorage {
	const { storageVar, bucketVar, localRoot } = SETTINGS[kind];
	const backend = env[storageVar] ?? "local";
	if (backend === "local") return createLocalStorage(localRoot, { env });
	if (backend !== "neon")
		throw new Error(`Unsupported ${storageVar}: ${backend}`);
	const bucket = env[bucketVar];
	if (!bucket || !env.AWS_ENDPOINT_URL_S3 || !env.AWS_REGION) {
		throw new Error(
			`Neon ${kind === "fonts" ? "font" : "icon"} storage requires ${bucketVar}, AWS_ENDPOINT_URL_S3, and AWS_REGION`,
		);
	}
	return createBucketStorage(bucket);
}

const SEGMENT = /^[a-z0-9_][a-z0-9._-]*$/i;

function checkKey(key: string): string {
	const segments = key.split("/");
	if (
		key.length === 0 ||
		key.length > 1024 ||
		!segments.every((segment) => SEGMENT.test(segment) && segment !== "..")
	) {
		throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
	}
	return key;
}

/** Whether writes to local disk are lost on this host (serverless platforms). */
function ephemeralHost(env: NodeJS.ProcessEnv): string | null {
	if (env.VERCEL) return "Vercel";
	if (env.NETLIFY) return "Netlify";
	if (env.AWS_LAMBDA_FUNCTION_NAME) return "AWS Lambda";
	return null;
}

export function createLocalStorage(
	root: string,
	options: { env?: NodeJS.ProcessEnv } = {},
): AssetStorage {
	const env = options.env ?? process.env;
	const resolve = (key: string) => path.join(root, ...checkKey(key).split("/"));

	async function walk(directory: string, prefix: string): Promise<string[]> {
		let entries: import("node:fs").Dirent[];
		try {
			entries = await readdir(directory, { withFileTypes: true });
		} catch (error) {
			if (isMissingObject(error)) return [];
			throw error;
		}
		const keys: string[] = [];
		for (const entry of entries) {
			const key = `${prefix}${entry.name}`;
			if (entry.isDirectory()) {
				keys.push(...(await walk(path.join(directory, entry.name), `${key}/`)));
			} else if (entry.isFile()) {
				keys.push(key);
			}
		}
		return keys;
	}

	return {
		kind: "local",
		async list(prefix = "") {
			// List the deepest folder the prefix names, then filter the rest.
			const folder = prefix.slice(0, prefix.lastIndexOf("/") + 1);
			const start = folder ? resolve(folder.slice(0, -1)) : root;
			const keys = await walk(start, folder);
			return keys.filter((key) => key.startsWith(prefix)).sort();
		},
		async read(key) {
			return new Uint8Array(await readFile(resolve(key)));
		},
		async has(key) {
			try {
				await access(resolve(key));
				return true;
			} catch (error) {
				if (isMissingObject(error)) return false;
				throw error;
			}
		},
		async write(key, data) {
			const file = resolve(key);
			await mkdir(path.dirname(file), { recursive: true });
			try {
				await writeFile(file, data, { flag: "wx" });
				return "written";
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code === "EEXIST")
					return "exists";
				throw error;
			}
		},
		async writeProblem() {
			const host = ephemeralHost(env);
			if (host) {
				return `${host} does not keep files written to local disk, so icons added here would be lost. Set ICON_STORAGE=neon and the bucket settings described in the README.`;
			}
			// The nearest folder that already exists must be writable.
			let directory = path.resolve(root);
			for (;;) {
				try {
					await access(directory, constants.W_OK);
					return null;
				} catch (error) {
					const parent = path.dirname(directory);
					if (!isMissingObject(error) || parent === directory) {
						return `The icon folder ${root} is not writable on this server. Make it writable, or set ICON_STORAGE=neon and the bucket settings described in the README.`;
					}
					directory = parent;
				}
			}
		},
	};
}

export function createBucketStorage(
	bucket: string,
	client = new S3Client({
		forcePathStyle: true,
		// S3-compatible stores such as Neon may not accept the newer default
		// checksum headers, so only send them when an operation requires them.
		requestChecksumCalculation: "WHEN_REQUIRED",
		responseChecksumValidation: "WHEN_REQUIRED",
	}),
): AssetStorage {
	return {
		kind: "neon",
		async list(prefix = "") {
			const keys: string[] = [];
			let token: string | undefined;
			do {
				const page = await client.send(
					new ListObjectsV2Command({
						Bucket: bucket,
						Prefix: prefix || undefined,
						ContinuationToken: token,
					}),
				);
				for (const object of page.Contents ?? []) {
					if (object.Key) keys.push(object.Key);
				}
				if (page.IsTruncated && !page.NextContinuationToken) {
					throw new Error(
						"Incomplete Neon listing: missing continuation token",
					);
				}
				token = page.IsTruncated ? page.NextContinuationToken : undefined;
			} while (token);
			return keys.sort();
		},
		async read(key) {
			const result = await client.send(
				new GetObjectCommand({ Bucket: bucket, Key: checkKey(key) }),
			);
			if (!result.Body) throw new Error("Neon returned an object without a body");
			return result.Body.transformToByteArray();
		},
		async has(key) {
			try {
				await client.send(
					new HeadObjectCommand({ Bucket: bucket, Key: checkKey(key) }),
				);
				return true;
			} catch (error) {
				if (isMissingObject(error)) return false;
				throw error;
			}
		},
		async write(key, data, contentType) {
			// Checked first rather than with a conditional put, which not every
			// S3-compatible store supports. Two admins adding the same icon at
			// the same moment would write the same bytes.
			if (await this.has(key)) return "exists";
			await client.send(
				new PutObjectCommand({
					Bucket: bucket,
					Key: checkKey(key),
					Body: typeof data === "string" ? Buffer.from(data) : data,
					ContentType: contentType,
				}),
			);
			return "written";
		},
		async writeProblem() {
			return null;
		},
	};
}

export function isMissingObject(error: unknown): boolean {
	if (typeof error !== "object" || error === null) return false;
	return (
		("code" in error && error.code === "ENOENT") ||
		("name" in error &&
			(error.name === "NoSuchKey" || error.name === "NotFound"))
	);
}
