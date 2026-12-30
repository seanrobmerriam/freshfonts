import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "../auth/admin.functions";
import { addIconInput, searchInput } from "./thesvg";
import { IconStorageReadOnlyError, iconSearchService } from "./thesvg.server";

export const searchIcons = createServerFn({ method: "GET" })
	.validator((value: string) => searchInput.parse(value))
	.handler(async ({ data }) => {
		try {
			return { ok: true as const, ...(await iconSearchService.search(data)) };
		} catch (error) {
			console.error("theSVG search failed", error);
			return {
				ok: false as const,
				error: "Could not search theSVG. Please try again.",
			};
		}
	});

// Writes to the shared catalog, so only a signed-in admin may call it.
export const addIcon = createServerFn({ method: "POST" })
	.middleware([requireAdmin])
	.validator((value: { slug: string; variant: string }) =>
		addIconInput.parse(value),
	)
	.handler(async ({ data }) => {
		try {
			return { ok: true as const, ...(await iconSearchService.add(data)) };
		} catch (error) {
			console.error("theSVG import failed", error);
			if (error instanceof IconStorageReadOnlyError)
				return { ok: false as const, error: error.message };
			return {
				ok: false as const,
				error:
					"Could not add this icon. Please try again or choose another variant.",
			};
		}
	});
