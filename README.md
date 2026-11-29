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

Logins come from two Worker secrets:

| Secret | Contents |
|---|---|
| `USERS` | JSON `{"username": "pbkdf2$…"}`. Passwords are stored only as salted PBKDF2 hashes |
| `SESSION_SECRET` | A random string that signs login cookies. Changing it logs everyone out |

To create or change accounts:

1. Write a file with one `username,password` per line. Usernames may use letters, numbers, `.`, `_` and `-`, and aren't case-sensitive.
2. Run `npm run make-users -- users.csv`. It prints the `USERS` value and a fresh `SESSION_SECRET`.
3. In the Cloudflare dashboard, go to **compoai → Settings → Variables and Secrets** and set both as **Secret**. Then delete `users.csv`.

Removing a user from `USERS` signs them out immediately. Sessions otherwise last 30 days.
