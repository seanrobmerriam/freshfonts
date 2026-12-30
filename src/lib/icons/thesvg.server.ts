import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { type AssetStorage, assetStorage } from "../storage.server.ts";
import {
	addIconInput,
	iconSlug,
	iconVariant,
	type SearchIcon,
	searchInput,
	variantFilename,
} from "./thesvg.ts";

const execFileAsync = promisify(execFile);
const registrySchema = z.object({
	icons: z
		.array(
			z.object({
				slug: iconSlug,
				title: z.string().max(200),
				aliases: z.array(z.string()),
				categories: z.array(z.string()),
				license: z.string().max(10_000),
				variants: z.array(iconVariant).min(1),
			}),
		)
		.max(50_000),
});

async function loadRegistry(): Promise<unknown> {
	const response = await fetch("https://thesvg.org/api/registry.json", {
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok)
		throw new Error("theSVG search is unavailable. Please try again.");
	return response.json();
}

async function runCli(slug: string, variant: string, directory: string) {
	const require = createRequire(path.join(process.cwd(), "package.json"));
	const cli = require.resolve("@thesvg/cli/dist/index.js");
	try {
		await execFileAsync(
			process.execPath,
			[
				cli,
				"add",
				slug,
				"--variant",
				variant,
				"--format",
				"svg",
				"--dir",
				directory,
			],
			{
				timeout: 30_000,
				maxBuffer: 1024 * 1024,
				windowsHide: true,
			},
		);
	} catch {
		throw new Error(
			"Could not download this icon from theSVG. Please try again.",
		);
	}
}

/** Thrown before downloading when this server cannot keep added icons. */
export class IconStorageReadOnlyError extends Error {
	override name = "IconStorageReadOnlyError";
}

interface ServiceOptions {
	/** Icon storage; keys are relative to the icons root. Defaults to `ICON_STORAGE`. */
	storage?: AssetStorage;
	loadRegistry?: () => Promise<unknown>;
	runCli?: (slug: string, variant: string, directory: string) => Promise<void>;
}

export function createIconSearchService(options: ServiceOptions = {}) {
	const storage = () => options.storage ?? assetStorage("icons");
	let cached:
		| { icons: z.infer<typeof registrySchema>["icons"]; expires: number }
		| undefined;
	let pending: Promise<z.infer<typeof registrySchema>["icons"]> | undefined;
	async function registry() {
		if (cached && cached.expires > Date.now()) return cached.icons;
		pending ??= (async () => {
			try {
				const { icons } = registrySchema.parse(
					await (options.loadRegistry ?? loadRegistry)(),
				);
				cached = { icons, expires: Date.now() + 5 * 60_000 };
				return icons;
			} finally {
				pending = undefined;
			}
		})();
		return pending;
	}
	function importedFile(slug: string, variant: string) {
		return `imported/${slug}/${variantFilename(variant)}.svg`;
	}
	return {
		async search(
			input: string,
		): Promise<{ icons: SearchIcon[]; total: number }> {
			const query = searchInput.parse(input).toLowerCase();
			const words = query.split(/\s+/);
			const matches = (await registry())
				.filter((icon) => {
					const text = [
						icon.slug,
						icon.title,
						...icon.aliases,
						...icon.categories,
					]
						.join(" ")
						.toLowerCase();
					return words.every((word) => text.includes(word));
				})
				.sort(
					(a, b) =>
						Number(b.slug === query) - Number(a.slug === query) ||
						a.title.localeCompare(b.title),
				);
			const shown = matches.slice(0, 48);
			// One listing per search, so bucket storage is not asked per icon.
			const installed = new Set(
				shown.length > 0 ? await storage().list("thesvg/imported/") : [],
			);
			const icons = shown.map((icon) => ({
				slug: icon.slug,
				title: icon.title,
				license: icon.license,
				variants: icon.variants,
				installed: icon.variants.filter((variant) =>
					installed.has(`thesvg/${importedFile(icon.slug, variant)}`),
				),
			}));
			return { icons, total: matches.length };
		},
		async add(input: { slug: string; variant: string }) {
			const { slug, variant } = addIconInput.parse(input);
			const icon = (await registry()).find((item) => item.slug === slug);
			if (!icon || !icon.variants.includes(variant))
				throw new Error(
					"This icon or variant is not available. Search again to refresh the results.",
				);
			const file = importedFile(slug, variant);
			const key = `thesvg/${file}`;
			const url = `/icons/thesvg/${file}`;
			const target = storage();
			const problem = await target.writeProblem();
			if (problem) throw new IconStorageReadOnlyError(problem);
			if (await target.has(key)) return { status: "existing" as const, url };
			const temporary = await mkdtemp(
				path.join(tmpdir(), "freshfonts-thesvg-"),
			);
			try {
				await (options.runCli ?? runCli)(slug, variant, temporary);
				const suffix =
					variant === "default" ? "" : `-${variantFilename(variant)}`;
				const source = path.join(temporary, `${slug}${suffix}.svg`);
				const svg = await readFile(source, "utf8");
				if (
					!/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(svg) ||
					!/<\/svg>\s*$/i.test(svg) ||
					/<script\b|\bon\w+\s*=/i.test(svg)
				) {
					throw new Error("theSVG returned an invalid SVG image.");
				}
				const written = await target.write(key, svg, "image/svg+xml");
				return {
					status: written === "written" ? ("added" as const) : ("existing" as const),
					url,
				};
			} finally {
				await rm(temporary, { recursive: true, force: true });
			}
		},
	};
}

export const iconSearchService = createIconSearchService();
