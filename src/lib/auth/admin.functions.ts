import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseStatus } from "@tanstack/react-start/server";
import {
	AdminAccessError,
	adminAuthFromEnv,
	assertAdmin,
	isAdminRequest,
} from "./admin.ts";

/**
 * Add to every server function that writes to the catalog (imports, uploads,
 * deletes). Anonymous calls get 401 (403 when ADMIN_TOKEN is not set) and the
 * handler never runs.
 */
export const requireAdmin = createMiddleware({ type: "function" }).server(
	async ({ next }) => {
		try {
			assertAdmin(getRequest(), adminAuthFromEnv());
		} catch (error) {
			if (error instanceof AdminAccessError) setResponseStatus(error.status);
			throw error;
		}
		return next();
	},
);

export interface AdminStatus {
	configured: boolean;
	signedIn: boolean;
}

export const getAdminStatus = createServerFn({ method: "GET" }).handler(
	async (): Promise<AdminStatus> => {
		const auth = adminAuthFromEnv();
		return {
			configured: auth.configured,
			signedIn: isAdminRequest(getRequest(), auth),
		};
	},
);
