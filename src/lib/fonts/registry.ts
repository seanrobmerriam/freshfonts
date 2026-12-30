import { parseFontFilename } from "./parser.ts";
import { assetStorage, createLocalStorage } from "../storage.server.ts";
import type { FontFamily, FontVariant } from "./types.ts";

/**
 * Lists font families from the storage set by `FONT_STORAGE`, or from a local
 * folder when `root` is given.
 */
export async function getFonts(root?: string): Promise<FontFamily[]> {
	const storage =
		root === undefined ? assetStorage("fonts") : createLocalStorage(root);
	return fontsFromKeys(await storage.list());
}

export function slugToFamilyName(slug: string): string {
	return slug
		.split("-")
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

export function fontsFromKeys(keys: string[]): FontFamily[] {
	const families = new Map<string, FontVariant[]>();
	for (const key of keys) {
		const parts = key.split("/");
		if (parts.length !== 2 || !/^[a-z0-9][a-z0-9-]*$/i.test(parts[0])) continue;
		try {
			const variant = parseFontFilename(parts[1]);
			const variants = families.get(parts[0]) ?? [];
			variants.push(variant);
			families.set(parts[0], variants);
		} catch {
			// Ignore unsupported keys just as the local registry ignores files.
		}
	}
	return [...families]
		.map(([slug, variants]) => ({
			slug,
			family: slugToFamilyName(slug),
			variants: variants.sort(
				(a, b) =>
					a.weight - b.weight ||
					(a.style === b.style ? 0 : a.style === "normal" ? -1 : 1),
			),
		}))
		.sort((a, b) => a.family.localeCompare(b.family));
}
