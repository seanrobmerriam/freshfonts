import { createFileRoute } from "@tanstack/react-router";
import { handleSignOut } from "../lib/auth/admin-routes.ts";

export const Route = createFileRoute("/admin_/sign-out")({
	server: {
		handlers: {
			POST: ({ request }) => handleSignOut(request),
		},
	},
});
