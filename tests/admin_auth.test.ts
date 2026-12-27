import assert from "node:assert/strict";
import test from "node:test";
import { handleSignIn, handleSignOut } from "../src/lib/auth/admin-routes.ts";
import {
	ADMIN_COOKIE,
	AdminAccessError,
	adminAuthFromEnv,
	assertAdmin,
	createAdminAuth,
	isSameOriginRequest,
	readCookie,
} from "../src/lib/auth/admin.ts";

const TOKEN = "correct horse battery staple 42";
const ORIGIN = "https://fonts.example.com";

function cookieFrom(response: Response): string | undefined {
	const header = response.headers.get("set-cookie");
	if (!header) return undefined;
	const [pair] = header.split(";");
	const [name, value] = pair.split("=");
	return name === ADMIN_COOKIE ? value : undefined;
}

function request(
	pathname: string,
	init: RequestInit & { cookie?: string } = {},
): Request {
	const headers = new Headers(init.headers);
	if (init.cookie) headers.set("cookie", `${ADMIN_COOKIE}=${init.cookie}`);
	return new Request(`${ORIGIN}${pathname}`, { ...init, headers });
}

function signInRequest(token: string, headers: Record<string, string> = {}) {
	return request("/admin/sign-in", {
		method: "POST",
		body: new URLSearchParams({ token }),
		headers: { "sec-fetch-site": "same-origin", ...headers },
	});
}

test("admin sign-in is off unless ADMIN_TOKEN has at least 16 characters", () => {
	for (const token of [undefined, "", "   ", "short-token"]) {
		const auth = createAdminAuth({ token });
		assert.equal(auth.configured, false);
		assert.equal(auth.checkToken(token ?? ""), false);
		assert.equal(auth.checkToken(TOKEN), false);
		assert.equal(auth.issueSession(), null);
	}
	assert.equal(createAdminAuth({ token: TOKEN }).configured, true);
});

test("only the exact admin token is accepted", () => {
	const auth = createAdminAuth({ token: TOKEN });
	assert.equal(auth.checkToken(TOKEN), true);
	for (const guess of [
		"",
		"correct horse",
		`${TOKEN} `,
		TOKEN.toUpperCase(),
		"x".repeat(1000),
	]) {
		assert.equal(auth.checkToken(guess), false);
	}
});

test("sessions are signed, expire, and stop working when the token changes", () => {
	let now = 1_000_000;
	const auth = createAdminAuth({
		token: TOKEN,
		now: () => now,
		maxAgeSeconds: 60,
	});
	const session = auth.issueSession();
	assert.ok(session);
	assert.equal(session.maxAge, 60);
	assert.equal(auth.verifySession(session.value), true);
	assert.equal(auth.verifySession(undefined), false);
	assert.equal(auth.verifySession(""), false);
	assert.equal(auth.verifySession("garbage"), false);
	assert.equal(auth.verifySession(`${session.value}x`), false);
	const [version, expires, mac] = session.value.split(".");
	assert.equal(
		auth.verifySession(`${version}.${Number(expires) + 3600}.${mac}`),
		false,
		"extending the expiry invalidates the signature",
	);
	assert.equal(
		createAdminAuth({ token: `${TOKEN}-rotated` }).verifySession(session.value),
		false,
		"rotating ADMIN_TOKEN signs everyone out",
	);
	now += 61_000;
	assert.equal(auth.verifySession(session.value), false, "expired");
});

test("reads the admin cookie from a cookie header", () => {
	assert.equal(readCookie(null, ADMIN_COOKIE), undefined);
	assert.equal(readCookie("theme=dark", ADMIN_COOKIE), undefined);
	assert.equal(
		readCookie(`theme=dark; ${ADMIN_COOKIE}=abc.123; other=1`, ADMIN_COOKIE),
		"abc.123",
	);
	assert.equal(readCookie(`x${ADMIN_COOKIE}=nope`, ADMIN_COOKIE), undefined);
});

test("write access needs a valid session and a configured server", () => {
	const auth = createAdminAuth({ token: TOKEN });
	const session = auth.issueSession();
	assert.ok(session);

	const anonymous = () => assertAdmin(request("/_serverFn/addIcon"), auth);
	assert.throws(
		anonymous,
		(error) => error instanceof AdminAccessError && error.status === 401,
	);
	assert.throws(
		() => assertAdmin(request("/", { cookie: "forged.123.abc" }), auth),
		(error) => error instanceof AdminAccessError && error.status === 401,
	);
	assert.doesNotThrow(() =>
		assertAdmin(request("/", { cookie: session.value }), auth),
	);
	assert.throws(
		() =>
			assertAdmin(
				request("/", { cookie: session.value }),
				createAdminAuth({ token: undefined }),
			),
		(error) => error instanceof AdminAccessError && error.status === 403,
	);
});

test("signing in with the right token sets a strict, HttpOnly session cookie", async () => {
	const auth = createAdminAuth({ token: TOKEN });
	const response = await handleSignIn(signInRequest(TOKEN), auth);
	assert.equal(response.status, 303);
	assert.equal(response.headers.get("location"), "/icon-search");
	const header = response.headers.get("set-cookie") ?? "";
	assert.match(header, /HttpOnly/);
	assert.match(header, /SameSite=Strict/);
	assert.match(header, /Path=\//);
	assert.match(header, /Secure/);
	assert.match(header, /Max-Age=\d+/);
	assert.equal(response.headers.get("cache-control"), "no-store");
	const value = cookieFrom(response);
	assert.ok(value);
	assert.notEqual(value, TOKEN, "the token itself is never stored");
	assert.equal(auth.verifySession(value), true);

	const local = await handleSignIn(
		new Request("http://localhost:3000/admin/sign-in", {
			method: "POST",
			body: new URLSearchParams({ token: TOKEN }),
		}),
		auth,
	);
	assert.doesNotMatch(local.headers.get("set-cookie") ?? "", /Secure/);
});

test("wrong tokens, disabled servers and cross-site posts get no session", async () => {
	const auth = createAdminAuth({ token: TOKEN });
	const wrong = await handleSignIn(signInRequest("nope"), auth);
	assert.equal(wrong.status, 303);
	assert.equal(wrong.headers.get("location"), "/admin?error=invalid");
	assert.equal(wrong.headers.get("set-cookie"), null);

	const disabled = await handleSignIn(
		signInRequest(TOKEN),
		createAdminAuth({ token: undefined }),
	);
	assert.equal(disabled.headers.get("location"), "/admin?error=disabled");
	assert.equal(disabled.headers.get("set-cookie"), null);

	for (const headers of [
		{ "sec-fetch-site": "cross-site" },
		{ "sec-fetch-site": "same-site" },
	]) {
		const response = await handleSignIn(signInRequest(TOKEN, headers), auth);
		assert.equal(response.status, 403);
		assert.equal(response.headers.get("set-cookie"), null);
	}
	const foreign = await handleSignIn(
		request("/admin/sign-in", {
			method: "POST",
			body: new URLSearchParams({ token: TOKEN }),
			headers: { origin: "https://evil.example" },
		}),
		auth,
	);
	assert.equal(foreign.status, 403);
	assert.equal(foreign.headers.get("set-cookie"), null);
});

test("signing out clears the cookie, and only from the same site", async () => {
	const out = await handleSignOut(
		request("/admin/sign-out", {
			method: "POST",
			headers: { "sec-fetch-site": "same-origin" },
		}),
	);
	assert.equal(out.status, 303);
	assert.equal(out.headers.get("location"), "/");
	assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);

	const crossSite = await handleSignOut(
		request("/admin/sign-out", {
			method: "POST",
			headers: { "sec-fetch-site": "cross-site" },
		}),
	);
	assert.equal(crossSite.status, 403);
	assert.equal(crossSite.headers.get("set-cookie"), null);
});

test("same-origin checks accept forwarded hosts and plain clients", () => {
	assert.equal(isSameOriginRequest(request("/")), true);
	assert.equal(
		isSameOriginRequest(request("/", { headers: { origin: ORIGIN } })),
		true,
	);
	assert.equal(
		isSameOriginRequest(
			new Request("http://127.0.0.1:3000/admin/sign-in", {
				headers: {
					origin: "https://fonts.example.com",
					"x-forwarded-host": "fonts.example.com",
				},
			}),
		),
		true,
	);
	assert.equal(
		isSameOriginRequest(
			request("/", { headers: { origin: "https://fonts.example.com.evil" } }),
		),
		false,
	);
	assert.equal(
		isSameOriginRequest(request("/", { headers: { origin: "null" } })),
		false,
	);
});

test("reads ADMIN_TOKEN from the environment on every call", () => {
	const previous = process.env.ADMIN_TOKEN;
	try {
		delete process.env.ADMIN_TOKEN;
		assert.equal(adminAuthFromEnv().configured, false);
		process.env.ADMIN_TOKEN = TOKEN;
		assert.equal(adminAuthFromEnv().configured, true);
	} finally {
		if (previous === undefined) delete process.env.ADMIN_TOKEN;
		else process.env.ADMIN_TOKEN = previous;
	}
});
