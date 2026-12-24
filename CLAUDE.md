# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Clientra — an open-source client management platform for freelancers and agencies (clients, projects, proposals, contracts, templates, timesheets, notes, client portal, public portfolio). Originally scaffolded via Lovable; a Vite + React + TypeScript SPA backed by Supabase (Postgres + Auth + Storage + Edge Functions).

## Commands

- `npm run dev` — start the Vite dev server (port 8080). Runs `predev` first, which regenerates `public/sitemap.xml` via `scripts/generate-sitemap.ts`.
- `npm run build` — production build (also regenerates the sitemap via `prebuild`).
- `npm run build:dev` — build in development mode.
- `npm run lint` — run ESLint over the repo.
- `npm run typecheck` — TypeScript checks for app and node configs (`vite build` does not typecheck). CI (`.github/workflows/ci.yml`) runs lint, typecheck and build on every PR.
- `npm run preview` — preview a production build locally.

There is no test suite configured in this repo.

Package manager: both `bun.lockb`/`bun.lock` and `package-lock.json` are present; `predev`/`prebuild` scripts explicitly invoke `bunx`, so prefer `bun` for scripts that shell out, but either `npm` or `bun` works for install/dev/build.

Supabase CLI (`supabase/`) manages migrations and edge functions for the linked project (`supabase link --project-ref <ref>`; the upstream deployment is `jizouqjrdyfshhztqucd`). Migration files live in `supabase/migrations/` (timestamp-prefixed SQL, applied in order) and edge functions live in `supabase/functions/<name>/index.ts` (Deno, using `https://esm.sh` / `https://deno.land/std` imports, not npm).

## Architecture

**Routing (`src/App.tsx`)**: `react-router-dom` with two route classes — public (`/`, `/auth`, `/portal`, `/portfolio/:userId`) and protected app routes wrapped in `ProtectedRoute` + `AppLayout` (dashboard, clients, projects, proposals, contracts, templates, settings, profile, briefs). Auth state comes from `useAuth()` (src/hooks/useAuth.tsx), which wraps Supabase's session/user state.

**Landing page & SEO**: `src/pages/Landing.tsx` only redirects signed-in users; the page is `LandingContent` (`src/components/landing/`), which must stay free of Supabase/auth imports because the `clientra-prerender` plugin in `vite.config.ts` renders it to static HTML (`src/prerender.tsx`) into `dist/index.html` at build time. Every other route is served from the untouched shell `dist/app.html` (`vercel.json` rewrite, PWA `navigateFallback`). Title, description, FAQ and JSON-LD live in `src/components/landing/seo.ts` (keep `index.html`'s title/description in step); `scripts/generate-sitemap.ts` writes `sitemap.xml`, `robots.txt` and `llms.txt`. App pages are lazy-loaded per route in `App.tsx`.

**Data layer**: All data access goes through the Supabase client at `src/integrations/supabase/client.ts` (auto-generated, do not hand-edit) using `src/integrations/supabase/types.ts` for generated DB types. Data fetching/mutations use TanStack Query. There is no separate REST/API layer — client code talks to Supabase (Postgres via PostgREST, RLS-enforced) directly, or invokes edge functions for privileged/server-side work (email sending, PDF generation, token-based portal access, scheduled reminders).

**Multi-tenant workspace model (team management)**: Every core table is scoped by a `user_id` column enforced via Postgres RLS. Team members can be invited by an account owner and get full read/write access to the owner's data. Key pieces:
- `team_members` table (`owner_id`, `member_id`, `status: pending|active|revoked`).
- Security-definer SQL functions `get_accessible_user_ids(uuid)` (used in RLS policies — resolves to the user's own id plus any owner ids they're an active team member of) and `get_owner_id(uuid)` (used client-side for inserts — resolves to the workspace owner's id).
- Client-side, use the `useWorkspaceUser()` hook (`src/hooks/useWorkspaceUser.ts`) to get `workspaceUserId` and write all new records with that id (not `user.id` directly), so team members' writes land in the owner's workspace.
- `useAuth` auto-activates pending team invitations by email on sign-in.
- When adding a new table that should be workspace-scoped, follow this same pattern: RLS policy using `get_accessible_user_ids(auth.uid())`, and client inserts using `workspaceUserId` from `useWorkspaceUser()`.

**Leads (`docs/features/leads.md`)**: enquiries live in `leads` until won; the portfolio form creates a lead, not a client. Never create the client/project for a lead from the client side: call the `convert_lead()` RPC. Lead values are in `lead_amounts` (financial access only), not on `leads`.

**AMCs (`docs/features/amcs.md`)**: an AMC is a contract with `contract_type = 'amc'`. Included hours are in `amc_terms`, the extra-hour rate in `amc_rates` (financial access only), and hours are counted by `summarizeAmc()` (`src/lib/amc.ts`) from `timesheets`. Invoice extra work only through the `create_extra_hours_invoice()` RPC, which also marks it as billed.

**Token-based public access**: Client portal (`/portal`) and public portfolio (`/portfolio/:userId`) pages, plus proposal/contract "share" links, use signed access tokens (`proposal_access_tokens`, `contract_access_tokens` tables and `src/lib/proposal-portal-access.ts` / `contract-portal-access.ts`) rather than Supabase auth sessions. The `client-portal` edge function is the token-authenticated entry point for external (non-authenticated) actions like approving/rejecting a proposal or signing a contract.

**Edge functions** (`supabase/functions/*/index.ts`, Deno runtime): handle anything requiring the service role key or third-party APIs — `send-proposal-email` / `send-notification-email` (Resend; sender comes from the `EMAIL_FROM_ADDRESS` secret via `_shared/email.ts`; HTML must be escaped), `generate-proposal-pdf`, `portfolio-onboard`, `portfolio-image-url`, `delete-account`, `client-portal`, and cron-triggered `contract-renewal-reminders` / `proposal-expiry-reminders` / `generate-recurring-invoices` / `generate-recurring-expenses` / `invoice-due-reminders` (one payment reminder 3 days before an invoice's due date, tracked by `invoices.due_reminder_sent_for`) (scheduled via `pg_cron`, which reads the function base URL and service role key from the Vault secrets `project_url` and `service_role_key` — never hardcode a project URL in a migration; see `supabase/config.toml` for `verify_jwt = false` functions that must be publicly invokable). All edge functions must handle CORS `OPTIONS` preflight explicitly, including for `PUT` requests. Shared Deno helpers live in `supabase/functions/_shared/`. Required secrets are listed in `supabase/functions/.env.example`; frontend env vars in `.env.example`.

**UI stack**: shadcn/ui components (`src/components/ui/`, configured via `components.json`) on top of Radix primitives, Tailwind CSS (`tailwind.config.ts`), `lucide-react` icons. Feature components are grouped by domain under `src/components/{clients,contracts,dashboard,layout,notes,notifications,proposals,settings,shared,templates,timesheets}`. Pages live in `src/pages/` and are thin — most logic lives in hooks/components.

**Editors & exports**: Proposal/contract/template rich text uses TipTap (`@tiptap/react` + extensions). PDF export (`src/lib/pdf-export.ts`) renders the HTML once with `html2canvas` and slices it into A4 pages with `jsPDF`: page breaks fall between lines, table rows and list items (never straight after a heading), and proposals/contracts pass `branding` for a letterhead and `title` for the page footer. Where there is no browser (the `generate-recurring-invoices` cron job), invoices are rendered server-side with jsPDF by `supabase/functions/_shared/invoice-pdf.ts`, which mirrors `buildInvoicePdfHtml` in `src/pages/Invoices.tsx` — change both together. `.docx` export uses `html-docx-js-typescript`.

**Design system conventions**: Inter for UI text (Tailwind `font-sans`; Poppins only in generated invoice/PDF HTML, Hurricane for signatures; all bundled via `@fontsource` in `src/fonts.ts`, never loaded from Google Fonts), primary color `#0284C5`, currency is Rupee (₹) formatted with `en-IN` locale, headerless sidebar layout (`AppLayout`).

## Security conventions

- Sanitize any user-supplied HTML before rendering with DOMPurify (`dompurify` dep).
- Every email body comes from `supabase/functions/_shared/emails.ts`, built on the shared layout and blocks in `_shared/email-template.ts` (which escape all text). Add new emails there rather than writing HTML in a function: client-facing emails use `senderBrand(branding_settings)`, emails to Clientra users use `clientraBrand()`.
- New tables must ship with RLS policies from the start — never rely on client-side filtering alone. Use `get_accessible_user_ids()` for read policies so team members are covered.
- Inserts must use the workspace owner's id (`useWorkspaceUser`), not `auth.uid()`/`user.id` directly, or team-member writes will be misattributed/invisible to the owner.
- A new workspace-scoped table that references `clients`/`projects`/`contracts` by id must also get the `enforce_same_workspace_refs` trigger (see `20261004100000_security_hardening.sql`), so a row can't point at another workspace's records (the portal and portfolio read those with elevated rights).
- Account deletion (`delete-account` → `delete_user_data()`) sweeps every public table with a `user_id` column automatically. A new table that stores a user's data under a different column (like `owner_id`) must be added to `delete_user_data()`, and new storage buckets to `STORAGE_BUCKETS` in `delete-account`.
- Hosted-plan limits live in the single-row `app_settings` table (`max_workspaces`, `max_members_per_workspace`; NULL = unlimited). They are enforced in the database (`enforce_workspace_signup_limit` trigger on `auth.users`, `assert_workspace_seat_available` from `guard_team_member_write`), and the UI only mirrors them via `free_signups_open()` / `my_workspace_seats()`.
- Supabase Auth calls that create a session or send email (`signInWithPassword`, `signUp`, `resetPasswordForEmail`) must pass a token from the `<Captcha>` component (`src/components/auth/Captcha.tsx`, Cloudflare Turnstile, active when `VITE_TURNSTILE_SITE_KEY` is set) and reset it afterwards; Supabase rejects them once CAPTCHA is enabled. Third-party script or frame origins must also be added to the CSP in `vercel.json`.
- Amounts (`cost_breakdown` on proposals, contracts, invoices and recurring invoices, and `contracts.value`) can't be selected by signed-in users: use `DOCUMENT_COLUMNS` + `withAmounts()` (`src/lib/document-amounts.ts`), which read them through `get_document_amounts()` for people with financial access. Never `select('*')` (or a bare `.select()` after a write) on those four tables, and give any column added to them its own `GRANT SELECT (column) ... TO authenticated`.
- Client emails for proposals, contracts and invoices must carry the document's PDF: a PDF that can't be made stops the send. The figures come from `get_sending_amounts()` (`amountsForSending()`), which anyone with `update` on the module may call, so a sender without financial access still sends a complete document.
- Storage policies for workspace files go through `can_access_workspace_file(path, module, actions, needs_financials)`, so files follow the same permissions as the records they belong to.
- The owner's data export (`src/lib/workspace-export.ts`) lists tables explicitly: add new workspace tables there, and keep secrets (access tokens, password hashes) out.
- New passwords go through `checkNewPassword()` (`src/lib/password-policy.ts`): length/character rules plus a k-anonymity Have I Been Pwned check. Changing a password from Profile requires the current password.
- `team_members` rows can only be created as pending invitations; only the invitee binds to one (`accept_team_invitations()` RPC or the email-confirmation trigger). Don't write `member_id`/`status = 'active'` from the client.
- User-supplied links rendered as `href` go through `safeHttpUrl()` and brand colours through `safeHexColor()` (`src/lib/sanitize.ts`). Never write decoded text back through `innerHTML`.
- User-triggered email functions must take recipients from the database, not the request, and run caller-supplied links, CC lists and attachments through `supabase/functions/_shared/email-guard.ts` (app-origin links only, capped CC, PDF-only attachments, daily quota).

## Project memory

This repo (originally built with Lovable) keeps feature-level design notes under `.lovable/memory/` — `.lovable/memory/index.md` is an index into per-feature notes (client portal, PDF generation, proposals/templates, contracts, email service, automated reminders, security standards, public portfolio, team management, etc.). Check there for prior design decisions before re-deriving them from code.
