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
