import { createFileRoute } from "@tanstack/react-router";
import { serveIcon } from "../lib/icons/serve.server.ts";

export const Route = createFileRoute("/icons/$collection_/$file/$")({
	server: {
		handlers: {
			async GET({ params }) {
				const file = params._splat
					? `${params.file}/${params._splat}`
					: params.file;
				return serveIcon(params.collection, file);
			},
		},
	},
});
