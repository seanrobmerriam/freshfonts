import { Field } from "@ark-ui/react/field";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SignOutButton } from "../components/SignOutButton";
import { Button } from "../components/ui/Button";
import { getAdminStatus } from "../lib/auth/admin.functions";

const errors = {
	invalid: "That admin token is not right. Please try again.",
	disabled:
		"Admin sign-in is not set up on this server. Set ADMIN_TOKEN and restart it.",
} as const;

type SignInError = keyof typeof errors;

export const Route = createFileRoute("/admin")({
	validateSearch: (search: Record<string, unknown>): { error?: SignInError } =>
		typeof search.error === "string" && search.error in errors
			? { error: search.error as SignInError }
			: {},
	loader: () => getAdminStatus(),
	head: () => ({
		meta: [
			{ title: "Admin sign-in | Freshfonts" },
			{ name: "robots", content: "noindex" },
		],
	}),
	component: AdminPage,
});

function AdminPage() {
	const { configured, signedIn } = Route.useLoaderData();
	const { error } = Route.useSearch();

	return (
		<main className="max-w-md mx-auto px-4 py-12">
			<Link to="/" className="ui-link ui-link-hover text-sm opacity-70">
				← Back to Freshfonts
			</Link>
			<h1 className="mt-6 text-4xl font-bold">Admin</h1>
			{signedIn ? (
				<>
					<p className="mt-3 opacity-70">
						You are signed in and can add icons to the shared catalog.
					</p>
					<div className="mt-6 flex flex-wrap gap-2">
						<Link to="/icon-search" className="ui-button ui-button-primary">
							Search for icons
						</Link>
						<SignOutButton />
					</div>
				</>
			) : !configured ? (
				<p role="alert" className="ui-notice mt-6">
					Admin sign-in is off. Set the <code>ADMIN_TOKEN</code> environment
					variable (at least 16 characters) on the server and restart it.
				</p>
			) : (
				<>
					<p className="mt-3 opacity-70">
						Sign in with the admin token to add icons to the shared catalog.
					</p>
					{error && (
						<p role="alert" className="ui-notice ui-notice-error mt-6">
							{errors[error]}
						</p>
					)}
					<form method="post" action="/admin/sign-in" className="mt-6">
						<Field.Root required>
							<Field.Label className="block font-semibold mb-2">
								Admin token
							</Field.Label>
							<Field.Input
								type="password"
								name="token"
								autoComplete="current-password"
								className="ui-input w-full"
							/>
						</Field.Root>
						<Button type="submit" className="ui-button-primary mt-4">
							Sign in
						</Button>
					</form>
				</>
			)}
		</main>
	);
}
