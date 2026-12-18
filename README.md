# GODGEN AI

GODGEN AI is a mobile-first creative workspace. The static frontend is hosted on GitHub Pages; the API is designed for Cloudflare Workers, D1 and Workers AI.

## Selected product settings
- Owner + selected staff admin access.
- Images, PDF and common documents are planned for attachments (private object storage is a later step).
- No app-level daily chat cap; Cloudflare/provider usage and account limits still apply.
- 10 image generations per user per India calendar day.

## Repository layout
- `index.html` — GitHub Pages frontend preview.
- `worker/src/index.js` — Cloudflare Worker API.
- `worker/wrangler.toml` — D1 and Workers AI bindings.
- `worker/migrations/0001_init.sql` — D1 database schema.

## API endpoints
- `GET /api/health` — API and D1 health check.
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`.
- `POST /api/chat` — authenticated Workers AI chat.
- `POST /api/image` — authenticated image generation; D1 trigger enforces 10 per India day.
- `GET /api/usage` — remaining image quota.
- `GET /api/admin/users` and `PATCH /api/admin/users/:id` — owner/staff admin listing and owner-only block controls.

## Cloudflare setup (one-time)
1. In Cloudflare, create a D1 database named `godgen-ai-db`.
2. Copy its database ID and replace `REPLACE_WITH_YOUR_D1_DATABASE_ID` in `worker/wrangler.toml`.
3. Create a Worker named `godgen-ai-api` and connect this repository, or deploy the `worker` directory with Wrangler.
4. Ensure the Worker has a D1 binding named `DB` pointing to `godgen-ai-db` and a Workers AI binding named `AI`.
5. Apply `worker/migrations/0001_init.sql` to D1 using Cloudflare's D1 migration workflow.
6. Set the Worker secret `OWNER_EMAIL` to the email address that should receive the initial owner role. Do not add it to GitHub source.
7. Deploy the Worker and test `https://YOUR-WORKER.workers.dev/api/health`.

Official guides:
- [Cloudflare D1 getting started](https://developers.cloudflare.com/d1/get-started/)
- [Workers AI bindings](https://developers.cloudflare.com/workers-ai/configuration/bindings/)
- [Workers secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## Security and current limitations
- Never put passwords, session tokens, Cloudflare API tokens, or provider secrets in the frontend or repository.
- Passwords are salted and PBKDF2-hashed; API sessions are random tokens stored only as SHA-256 hashes.
- Admin access is checked by the Worker. The owner email is read only from the server-side `OWNER_EMAIL` secret; staff roles must be granted deliberately in D1.
- This is an initial backend foundation. Email verification, password reset, robust rate limiting/abuse controls, staff invite acceptance, private file storage (R2), and full frontend-to-API wiring still need to be completed and tested before public launch.
- Workers AI usage may incur charges or be subject to account limits. Check Cloudflare usage/pricing before enabling it. If account terms require an adult, ask a parent/guardian to handle account setup.
- Do not enter real credentials on the current frontend preview until the API URL is configured and authentication is fully tested.
