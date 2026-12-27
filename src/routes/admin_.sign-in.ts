import { createFileRoute } from "@tanstack/react-router";
import { handleSignIn } from "../lib/auth/admin-routes.ts";
import { adminAuthFromEnv } from "../lib/auth/admin.ts";

export const Route = createFileRoute("/admin_/sign-in")({
	server: {
		handlers: {
			POST: ({ request }) => handleSignIn(request, adminAuthFromEnv()),
		},
	},
});
