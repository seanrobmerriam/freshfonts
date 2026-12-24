# Freshfonts — TanStack Start

Self-hosted WOFF2 fonts and SVG icons, migrated from the Fresh/Deno app to
TanStack Start, React 19, Vite, and Nitro. Interactive components use Ark UI with Tailwind CSS v4 and app-owned styles.

## Run

Use Node.js 22.18+ and Bun. Run commands from this directory:

```sh
bun install
bun run dev
```

Open http://localhost:3000. The home page lists fonts and icon collections,
with interactive font previews and copyable embed snippets. Detail pages show
font weights or an icon collection's SVGs.

Anyone can open `/icon-search` to search and preview theSVG icons. Adding icons
changes the shared catalog, so it needs the admin to be signed in (see
[Admin sign-in](#admin-sign-in)). Once signed in, use **Search for more icons**
above the icon collections, choose an available variant, and click **Add**. The server uses the installed `@thesvg/cli` to download the SVG into
`assets/icons/thesvg/imported/<slug>/<variant>.svg`; the catalog refreshes without
a rebuild. Existing files are preserved. Search, previews, and new downloads
require internet access; icons already added are served locally.

```sh
bun run test       # Ported unit tests using Node's test runner
bun run typecheck  # TypeScript
bun run check      # Biome formatting and lint checks
bun run build      # Production build
bun run start      # Node/Nitro server (default port 3000)
```

Set `PORT` to change the production port, for example `PORT=3100 bun run start`.

## Admin sign-in

Write actions (adding icons today, and uploads or deletes later) only run for a
signed-in admin. Set a long random secret in the `ADMIN_TOKEN` server
environment variable, at least 16 characters:

```sh
export ADMIN_TOKEN="$(openssl rand -hex 32)"
bun run dev   # or bun run start in production
```

Then open `/admin`, enter the token, and you are sent to `/icon-search` with the
**Add** buttons visible. Signing in sets a `freshfonts_admin` session cookie that
is `HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS, and expires after 7 days.
The cookie holds a signed expiry, never the token itself. Changing
`ADMIN_TOKEN` signs every session out. Use **Sign out** on `/admin` or
`/icon-search` to end a session early.

If `ADMIN_TOKEN` is missing or shorter than 16 characters, sign-in is turned off
and every write action is refused, so a fresh deploy is read-only until you set
it. Anonymous write calls get `401`; calls on a server without a token get
`403`. Visitors who are not signed in do not see the **Add** buttons or the
**Search for more icons** link; search and preview stay public.

When adding a new write server function, add the `requireAdmin` middleware from
`src/lib/auth/admin.functions.ts`:

```ts
export const deleteIcon = createServerFn({ method: "POST" })
	.middleware([requireAdmin])
	.handler(async () => { /* … */ });
```

## Assets

Place fonts in `assets/fonts/<family-slug>/<weight>[-italic].woff2` and SVG icons
in `assets/icons/<collection-slug>/**/*.svg` (nested folders are supported). Font
weights must be 100–900 in increments of 100; italic filenames use `-italic`. Unsupported font files are
ignored. Registries scan the filesystem per request without caching, so new
assets are discovered without a rebuild.

Assets are local and ignored by Git; `.gitkeep` files preserve empty roots.
The existing local font collection has been copied into this app. When deploying,
include `assets/fonts` and `assets/icons` alongside `.output` and start the server
from the project directory. The `.output` build alone does not contain these
runtime assets.

Icon imports also require the installed production dependencies (`bun install
--production`, including `@thesvg/cli`) and write access to `assets/icons/thesvg`.
Adding icons changes the shared server catalog for all visitors, so it requires
`ADMIN_TOKEN` on the server and a signed-in admin.

## Routes

| URL | Behavior |
| --- | --- |
| `/` | Font and icon catalog |
| `/icon-search` | Search and preview theSVG icons; the signed-in admin can add them |
| `/admin` | Admin sign-in and sign-out |
| `/admin/sign-in`, `/admin/sign-out` | Form `POST` endpoints that set or clear the admin session cookie |
| `/fonts/<family>` | Font details and previews |
| `/icons/<collection>` | SVG collection browser |
| `/fonts/<family>.css` | All variants as `@font-face` rules |
| `/css?family=Allan:400,700&family=Honk:400` | Google Fonts style CSS selection |
| `/fonts/<family>/<file>.woff2` | Font binary |
| `/icons/<collection>/<file>.svg` | SVG file |

Omit weights in `/css` to select all variants. CSS responses allow cross-origin
embeds and cache for one hour. Font and SVG responses allow cross-origin access
and use one-year immutable caching. File routes validate path segments and
filenames before reading the filesystem.

The starter's oRPC endpoints and TanStack Query integration are retained.

## Source layout

- `src/routes/`: TanStack pages and server endpoints; file routes are generated
  into `src/routeTree.gen.ts` by Vite.
- `src/lib/catalog.functions.ts`: server functions for catalog/detail loaders.
- `src/lib/fonts/`, `src/lib/icons/`: types, filesystem registries, parsing, CSS.
- `src/components/`, `src/islands/`: React components, clipboard controls, and
  preview context (the migrated islands are ordinary React components).
- `src/styles.css`: Tailwind, theme tokens, and Ark UI component styling.
- `tests/`: migrated parser, query, registry, CSS, and embed tests.

The original Fresh source remains in the parent directory for reference; this
project runs independently and does not import from it.

### Optional Neon Object Storage for fonts

By default fonts are read from `assets/fonts`. To use a Neon bucket instead, use
[Neon Object Storage setup](https://neon.com/docs/storage/get-started) to create a
private bucket on a supported project and branch, and pull its S3 credentials.
Set these server environment variables:

```sh
FONT_STORAGE=neon
NEON_FONT_BUCKET=fonts
AWS_ENDPOINT_URL_S3=https://your-branch-storage-endpoint
AWS_REGION=us-east-2
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key
```

Use the branch-specific values supplied by Neon; keep credentials secret and
provide them to the production server as well. Upload fonts to the bucket with
keys such as `inter/400.woff2` and `inter/700-italic.woff2`, preserving the same
family and filename layout as the local directory. For example, with the AWS CLI:

```sh
aws --endpoint-url "$AWS_ENDPOINT_URL_S3" s3 sync assets/fonts/ "s3://$NEON_FONT_BUCKET/" --exclude '.gitkeep'
```

The server lists objects on each catalog request and reads font bytes from the
bucket on demand. Existing font URLs, CSS, and response headers stay the same;
icons continue to use local files. Set `FONT_STORAGE=local` (or omit it) to
switch back. Storage and permission errors are reported rather than silently
falling back to a different catalog. As font responses are cached for one year,
use a new family URL when replacing published font bytes.
