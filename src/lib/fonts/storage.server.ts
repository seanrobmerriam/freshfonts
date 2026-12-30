import { assetStorage, isMissingObject } from "../storage.server.ts";

/** Reads one font file from the storage set by `FONT_STORAGE`. */
export async function readFont(
	family: string,
	file: string,
): Promise<Uint8Array> {
	return assetStorage("fonts").read(`${family}/${file}`);
}

export function isMissingFont(error: unknown): boolean {
	return isMissingObject(error);
}
