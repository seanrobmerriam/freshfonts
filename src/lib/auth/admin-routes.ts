import {
	type AdminAuth,
	clearedSessionCookie,
	isSameOriginRequest,
	isSecureRequest,
	sessionCookie,
} from "./admin.ts";

function redirect(location: string, cookie?: string): Response {
	const headers = new Headers({ location, "cache-control": "no-store" });
	if (cookie) headers.set("set-cookie", cookie);
	return new Response(null, { status: 303, headers });
}

function crossSite(): Response {
	return new Response("Cross-site requests are not allowed.", {
		status: 403,
		headers: { "cache-control": "no-store" },
	});
}

/** POST /admin/sign-in with a form field `token`. */
export async function handleSignIn(
	request: Request,
	auth: AdminAuth,
): Promise<Response> {
	if (!isSameOriginRequest(request)) return crossSite();
	if (!auth.configured) return redirect("/admin?error=disabled");
	let token = "";
	try {
		const value = (await request.formData()).get("token");
		if (typeof value === "string") token = value;
	} catch {
		// An unreadable body is treated like a wrong token.
	}
	const session = auth.checkToken(token) ? auth.issueSession() : null;
	if (!session) return redirect("/admin?error=invalid");
	return redirect(
		"/icon-search",
		sessionCookie(session, isSecureRequest(request)),
	);
}

/** POST /admin/sign-out. */
export async function handleSignOut(request: Request): Promise<Response> {
	if (!isSameOriginRequest(request)) return crossSite();
	return redirect("/", clearedSessionCookie(isSecureRequest(request)));
}
