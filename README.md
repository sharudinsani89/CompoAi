# CompoAI

A PWA that helps teachers mark compositions with Claude. It's hosted on Cloudflare Workers. See [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md) for the full plan.

## Local development

```bash
npm install
cp .dev.vars.example .dev.vars   # add your Anthropic key here (never committed)
npm run preview                  # builds the app and serves it at http://localhost:8787
```

`npm run check` runs lint, typecheck, tests and build.

## Deploying

The `compoai` Worker is deployed from the `main` branch in one of two ways:

- **Cloudflare Git integration** (no token needed): Cloudflare dashboard → Workers & Pages → Create → Import a repository. Pick this repo. Use build command `npm run build` and deploy command `npx wrangler deploy`.
- **GitHub Actions**: add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Every push to `main` then deploys.

Secrets such as `ANTHROPIC_API_KEY` are added in the Cloudflare dashboard under Worker → Settings → Variables and Secrets (type **Secret**).

## Teacher accounts

Accounts are managed by a **superadmin** on the in-app **Admin** page: add teachers, change their role (`superadmin` or `user`), reset passwords, and remove accounts. Removing an account signs that teacher out immediately; their projects stay. Sessions otherwise last 30 days.

Accounts are stored in the D1 `users` table (passwords only as salted PBKDF2 hashes). Settings:

| Setting | Where | Contents |
|---|---|---|
| `SESSION_SECRET` | Worker secret | A random string that signs login cookies. Changing it logs everyone out |
| `SUPERADMINS` | `wrangler.jsonc` vars | Usernames that are always superadmin and can't be demoted or removed (currently `sharudin`) |
| `USERS` | Worker secret | Only used once: when the `users` table is empty, its accounts are imported. JSON `{"username": "pbkdf2$…"}` |

First-time setup (or recovery if every account is lost): write one `username,password` per line in a file, run `npm run make-users -- users.csv`, set the printed `USERS` and `SESSION_SECRET` as **Secrets** in the Cloudflare dashboard (**compoai → Settings → Variables and Secrets**), then delete `users.csv`.
