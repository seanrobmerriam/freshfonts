import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Admin gate for write actions (icon imports today; uploads and deletes later).
 *
 * The server is configured with a single shared secret in `ADMIN_TOKEN`.
 * Signing in exchanges that token for a signed, expiring session cookie; the
 * token itself is never stored in the browser. Rotating `ADMIN_TOKEN` signs
 * every session out. Without a token of at least 16 characters, sign-in and
 * every write action stay switched off (fail closed).
 *
 * This module only uses `node:crypto` so it can be unit-tested without the app
 * runtime. Keep it out of client bundles: import it from server code only.
 */

export const ADMIN_COOKIE = "freshfonts_admin";
export const MIN_TOKEN_LENGTH = 16;
export const DEFAULT_SESSION_SECONDS = 7 * 24 * 60 * 60;

const SESSION_VERSION = "v1";

export interface AdminAuthOptions {
	token: string | undefined;
	now?: () => number;
	maxAgeSeconds?: number;
}

export interface AdminSession {
	value: string;
	maxAge: number;
}

export interface AdminAuth {
	configured: boolean;
	checkToken(input: string): boolean;
	issueSession(): AdminSession | null;
	verifySession(value: string | undefined): boolean;
}

function sha256(value: string): Buffer {
	return createHash("sha256").update(value, "utf8").digest();
}

function safeEqual(a: Buffer, b: Buffer): boolean {
	return a.length === b.length && timingSafeEqual(a, b);
}

export function createAdminAuth(options: AdminAuthOptions): AdminAuth {
	const token = options.token?.trim() ?? "";
	const configured = token.length >= MIN_TOKEN_LENGTH;
	const now = options.now ?? Date.now;
	const maxAge = options.maxAgeSeconds ?? DEFAULT_SESSION_SECONDS;
	const tokenDigest = sha256(token);
	// Sessions are signed with a key derived from the token, so the cookie never
	// reveals the token and a new token invalidates every old session.
	const key = createHmac("sha256", token)
		.update("freshfonts admin session key")
		.digest();
	const sign = (payload: string) =>
		createHmac("sha256", key).update(payload).digest("base64url");

	return {
		configured,
		checkToken(input) {
			if (!configured || typeof input !== "string") return false;
			return safeEqual(sha256(input), tokenDigest);
		},
		issueSession() {
			if (!configured) return null;
			const expires = Math.floor(now() / 1000) + maxAge;
			const payload = `${SESSION_VERSION}.${expires}`;
			return { value: `${payload}.${sign(payload)}`, maxAge };
		},
		verifySession(value) {
			if (!configured || !value) return false;
			const parts = value.split(".");
			if (parts.length !== 3) return false;
			const [version, expires, mac] = parts;
			if (version !== SESSION_VERSION || !/^\d{1,12}$/.test(expires))
				return false;
			const expected = Buffer.from(sign(`${version}.${expires}`));
			if (!safeEqual(Buffer.from(mac), expected)) return false;
			return Number(expires) * 1000 > now();
		},
	};
}

/** Reads `ADMIN_TOKEN` on every call so tests and restarts see the current value. */
export function adminAuthFromEnv(): AdminAuth {
	return createAdminAuth({ token: process.env.ADMIN_TOKEN });
}

export function readCookie(
	header: string | null | undefined,
	name: string,
): string | undefined {
	if (!header) return undefined;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index === -1) continue;
		if (part.slice(0, index).trim() === name)
			return part.slice(index + 1).trim();
	}
	return undefined;
}

export function isSecureRequest(request: Request): boolean {
	const forwarded = request.headers
		.get("x-forwarded-proto")
		?.split(",")[0]
		?.trim();
	if (forwarded) return forwarded === "https";
	return new URL(request.url).protocol === "https:";
}

/**
 * Rejects cross-site form posts. Browsers send `Sec-Fetch-Site`; older ones
 * send `Origin`. Requests with neither (curl, scripts) are allowed, because the
 * session cookie is `SameSite=Strict` and never rides along cross-site anyway.
 */
export function isSameOriginRequest(request: Request): boolean {
	const site = request.headers.get("sec-fetch-site");
	if (site) return site === "same-origin";
	const origin = request.headers.get("origin");
	if (!origin) return true;
	let originHost: string;
	try {
		originHost = new URL(origin).host;
	} catch {
		return false;
	}
	const hosts = [
		new URL(request.url).host,
		request.headers.get("x-forwarded-host")?.split(",")[0]?.trim(),
		request.headers.get("host"),
	];
	return hosts.some((host) => host && host === originHost);
}

function cookieAttributes(secure: boolean, maxAge: number): string {
	return [
		"Path=/",
		"HttpOnly",
		"SameSite=Strict",
		`Max-Age=${maxAge}`,
		...(secure ? ["Secure"] : []),
	].join("; ");
}

export function sessionCookie(session: AdminSession, secure: boolean): string {
	return `${ADMIN_COOKIE}=${session.value}; ${cookieAttributes(secure, session.maxAge)}`;
}

export function clearedSessionCookie(secure: boolean): string {
	return `${ADMIN_COOKIE}=; ${cookieAttributes(secure, 0)}`;
}

export class AdminAccessError extends Error {
	readonly status: 401 | 403;
	constructor(status: 401 | 403, message: string) {
		super(message);
		this.name = "AdminAccessError";
		this.status = status;
	}
}

export function isAdminRequest(request: Request, auth: AdminAuth): boolean {
	return auth.verifySession(
		readCookie(request.headers.get("cookie"), ADMIN_COOKIE),
	);
}

/** Throws unless the request carries a valid admin session. */
export function assertAdmin(request: Request, auth: AdminAuth): void {
	if (!auth.configured)
		throw new AdminAccessError(
			403,
			"Changes are turned off because admin sign-in is not set up on this server.",
		);
	if (!isAdminRequest(request, auth))
		throw new AdminAccessError(401, "Sign in as the admin to make changes.");
}
