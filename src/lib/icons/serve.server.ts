import { assetStorage, isMissingObject } from "../storage.server.ts";

/** Answers `GET /icons/<collection>/<file>` from the configured icon storage. */
export async function serveIcon(
	collection: string,
	file: string,
): Promise<Response> {
	if (!isSafePathSegment(collection) || !isSafeSvgPath(file)) {
		return new Response("Not found", {
			status: 404,
		});
	}

	try {
		const data = await assetStorage("icons").read(`${collection}/${file}`);

		return new Response(new Uint8Array(data), {
			headers: {
				"Content-Type": "image/svg+xml; charset=utf-8",
				"Cache-Control": "public, max-age=31536000, immutable",
				"Access-Control-Allow-Origin": "*",
				...(file.startsWith("imported/")
					? {
							"Content-Security-Policy":
								"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:",
						}
					: {}),
			},
		});
	} catch (error) {
		if (isMissingObject(error)) {
			return new Response("Icon not found", {
				status: 404,
			});
		}

		console.error(error);

		return new Response("Internal Server Error", {
			status: 500,
		});
	}
}

function isSafePathSegment(value: string): boolean {
	return /^[a-z0-9][a-z0-9-]*$/i.test(value);
}

function isSafeSvgPath(value: string): boolean {
	const segments = value.split("/");
	const filename = segments.pop() ?? "";
	return (
		segments.every(isSafePathSegment) &&
		/^[a-z0-9][a-z0-9._-]*\.svg$/i.test(filename)
	);
}
