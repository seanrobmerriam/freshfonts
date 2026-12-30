import { once } from "node:events";
import { createServer, type Server } from "node:http";

/**
 * A tiny path-style S3 server for tests: ListObjectsV2 (two keys per page),
 * GET, HEAD and PUT against one in-memory bucket.
 */
export interface FakeS3 {
	endpoint: string;
	bucket: string;
	objects: Map<string, { body: Buffer; contentType?: string }>;
	requests: string[];
	env: Record<string, string>;
	close(): Promise<void>;
}

export async function startFakeS3(bucket: string): Promise<FakeS3> {
	const objects = new Map<string, { body: Buffer; contentType?: string }>();
	const requests: string[] = [];
	const server: Server = createServer(async (request, response) => {
		const url = new URL(request.url ?? "/", "http://localhost");
		requests.push(`${request.method} ${url.pathname}${url.search}`);
		const [, requestBucket, ...rest] = url.pathname.split("/");
		const key = decodeURIComponent(rest.join("/"));
		if (requestBucket !== bucket) {
			response.writeHead(404, { "Content-Type": "application/xml" });
			response.end("<Error><Code>NoSuchBucket</Code></Error>");
			return;
		}
		if (request.method === "GET" && url.searchParams.has("list-type")) {
			const prefix = url.searchParams.get("prefix") ?? "";
			const start = Number(url.searchParams.get("continuation-token") ?? 0);
			const keys = [...objects.keys()]
				.filter((name) => name.startsWith(prefix))
				.sort();
			const page = keys.slice(start, start + 2);
			const truncated = start + 2 < keys.length;
			response.setHeader("Content-Type", "application/xml");
			response.end(
				`<ListBucketResult><IsTruncated>${truncated}</IsTruncated>${
					truncated
						? `<NextContinuationToken>${start + 2}</NextContinuationToken>`
						: ""
				}${page.map((name) => `<Contents><Key>${name}</Key></Contents>`).join("")}</ListBucketResult>`,
			);
			return;
		}
		if (request.method === "PUT") {
			const chunks: Buffer[] = [];
			for await (const chunk of request) chunks.push(chunk as Buffer);
			objects.set(key, {
				body: Buffer.concat(chunks),
				contentType: request.headers["content-type"],
			});
			response.setHeader("ETag", '"fake"');
			response.end();
			return;
		}
		const object = objects.get(key);
		if (!object) {
			response.writeHead(404, { "Content-Type": "application/xml" });
			response.end(
				request.method === "HEAD"
					? undefined
					: "<Error><Code>NoSuchKey</Code><Message>Missing</Message></Error>",
			);
			return;
		}
		response.writeHead(200, {
			"Content-Type": object.contentType ?? "application/octet-stream",
			"Content-Length": object.body.length,
		});
		response.end(request.method === "HEAD" ? undefined : object.body);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("No fake S3 address");
	const endpoint = `http://127.0.0.1:${address.port}`;
	return {
		endpoint,
		bucket,
		objects,
		requests,
		env: {
			AWS_ENDPOINT_URL_S3: endpoint,
			AWS_REGION: "us-east-2",
			AWS_ACCESS_KEY_ID: "test",
			AWS_SECRET_ACCESS_KEY: "test",
		},
		async close() {
			server.close();
			await once(server, "close");
		},
	};
}

/** Runs `fn` with extra environment variables, restoring the old ones after. */
export async function withEnv<T>(
	values: Record<string, string | undefined>,
	fn: () => Promise<T>,
): Promise<T> {
	const previous = { ...process.env };
	for (const [name, value] of Object.entries(values)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
	try {
		return await fn();
	} finally {
		process.env = previous;
	}
}
