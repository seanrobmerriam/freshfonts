import { assetStorage, createLocalStorage } from "../storage.server.ts";
import type { Icon, IconSet } from "./types.ts";

/**
 * Lists icon collections from the storage set by `ICON_STORAGE`, or from a
 * local folder when `root` is given.
 */
export async function getIconSets(root?: string): Promise<IconSet[]> {
	const storage =
		root === undefined ? assetStorage("icons") : createLocalStorage(root);
	return iconSetsFromKeys(await storage.list());
}

/** Groups keys such as `lucide/arrows/up.svg` into collections of SVGs. */
export function iconSetsFromKeys(keys: string[]): IconSet[] {
	const sets = new Map<string, Icon[]>();
	for (const key of keys) {
		const slash = key.indexOf("/");
		if (slash <= 0) continue;
		const slug = key.slice(0, slash);
		const file = key.slice(slash + 1);
		if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) continue;
		if (!file.toLowerCase().endsWith(".svg")) continue;
		if (file.split("/").some((part) => part === "" || part === "..")) continue;
		const icons = sets.get(slug) ?? [];
		icons.push({ name: file.replace(/\.svg$/i, ""), file });
		sets.set(slug, icons);
	}
	return [...sets]
		.map(([slug, icons]) => ({
			slug,
			name: slugToDisplayName(slug),
			count: icons.length,
			icons: icons.sort((a, b) => a.name.localeCompare(b.name)),
		}))
		.sort((a, b) => a.name.localeCompare(b.name));
}

function slugToDisplayName(slug: string): string {
	return slug
		.split("-")
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}
