import { createFileRoute } from "@tanstack/react-router";
import { adminAuthFromEnv } from "../lib/auth/admin.ts";
import { handleSignIn } from "../lib/auth/admin-routes.ts";

export const Route = createFileRoute("/admin_/sign-in")({
	server: {
		handlers: {
			POST: ({ request }) => handleSignIn(request, adminAuthFromEnv()),
		},
	},
});
