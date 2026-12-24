import { Button } from "./ui/Button";

/** Plain form post, so signing out works before the app has hydrated. */
export function SignOutButton({ className = "" }: { className?: string }) {
	return (
		<form method="post" action="/admin/sign-out">
			<Button type="submit" className={`ui-button-outline ${className}`}>
				Sign out
			</Button>
		</form>
	);
}
