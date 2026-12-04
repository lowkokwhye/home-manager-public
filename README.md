# Home Manager v1.55.0

Home Manager brings your household’s shopping lists, shared calendars, announcements, important contacts, and how-to guides into one private app. Run your own copy on **Vercel** or self-host it with **Docker or Portainer**. Both options use PostgreSQL.

The source code is available under the MIT License. This repository is maintained by the author and does not accept outside pull requests or issues.

## Support Home Manager

If Home Manager is useful to you, you can [buy me a coffee on Ko-fi](https://ko-fi.com/kokanadan). Tips are optional and don’t unlock features, demo access, or priority support.

## Try the demo

[Open the public Home Manager demo](https://home-manager-demo.vercel.app/). No signup or access code is needed. Each visitor gets a separate household with sample data for 10 minutes; changes are discarded when the session ends. Please don’t enter real personal information. Uploads and external calendar subscriptions are disabled in the demo.

## Deployment options

| Deployment | Database | Announcement and How-To Guide files |
| --- | --- | --- |
| [Vercel](#deploy-on-vercel) · [Deploy to Vercel with an AI Agent](#deploy-to-vercel-with-an-ai-agent) | Dedicated Neon PostgreSQL database | Private Vercel Blob; 4 MiB per file |
| [Docker or Portainer](#deploy-with-docker-or-portainer) | PostgreSQL 16 service included in the stack | Persistent Docker volumes; 10 MiB per file |

## Deploy to Vercel with an AI Agent

**Tested on ChatGPT only.** The agent workflow was tested on a protected staging deployment; the production steps below describe how to deploy to your own Vercel project. Other agents will likely work if they have Git, a terminal, and authenticated access to Vercel and Neon, but haven’t been tested.

### What you need

- A copy of this repository you can access, plus a Git-enabled workspace with Node.js 22.x, npm, and an agent that can run commands. If you’re using ChatGPT, give it access to the checkout and a terminal, not just a chat window.
- Your own Vercel and Neon accounts. Start with a new Vercel project, a fresh Neon database, and a **private** Vercel Blob store. The agent can help create them if it has access. Check the current plan limits before provisioning anything.
- A way to sign in or approve GitHub, Vercel, or Neon access when prompted. Enter credentials and secrets in the provider dashboard or a secure local environment, not in the chat or repository.

### Copy and paste this prompt

~~~text
I want to deploy my own copy of Home Manager to Vercel. Target Production in my new project unless I ask for a staging deployment. The source is https://github.com/lowkokwhye/home-manager-public. Use my authorized checkout or copy of the repository. Read its README, vercel.json, scripts/vercel-build.sh, and server/migrate-postgres.js before making changes. Use the revision I specify, or the default branch if I haven’t specified one.

1. Check that Git, Node.js 22.x, npm, and authenticated Vercel and Neon access are available. Use the connected tools or an authenticated CLI. If I need to sign in, authorize access, or enter a secret securely, tell me exactly where; don’t ask me to paste a password, key, token, or database URL into chat.
2. Create or link a new Vercel project for my copy, using Vite, Node.js 22.x, and the repo root. Do not use the original author’s Vercel project, public demo, or any existing production database or storage. Stop and ask before spending money or enabling a paid plan. If I ask for staging, use a protected Preview with separate database and storage.
3. Create a fresh Neon PostgreSQL database and a private Vercel Blob store. Set DATABASE_URL (pooled Neon connection), BLOB_READ_WRITE_TOKEN (the private store), SETUP_TOKEN (64 random hex characters), and APP_PUBLIC_URL (the exact HTTPS origin for the stable domain, with no path) in the target environment. Never add secrets to Git, logs, or VITE_ variables.
4. Run npm ci in the checkout. Use the direct, unpooled Neon connection only as DATABASE_MIGRATION_URL for node server/migrate-postgres.js. Verify the migration against the new database, then clear the temporary variable. Leave HM_STAGING_BOOTSTRAP unset. Do not import anyone’s real household data.
5. After provisioning and initializing the database, deploy the selected revision to my new project using Vercel’s Production environment (for example, vercel --prod from the linked checkout). If I requested staging instead, deploy to Preview. Verify /api/health returns ok and the setup or sign-in page loads on the configured URL. Let me complete first-time administrator setup privately. With a test account and synthetic data, check that a shopping change persists and a small attachment can be uploaded and downloaded by a signed-in user. Don’t enable scheduled jobs unless I ask.
6. Give me the deployment URL, the source revision, which checks passed, and anything I still need to do. Don’t print secrets or claim checks you couldn’t perform.
~~~

For the manual steps and environment-variable details, see [Deploy on Vercel](#deploy-on-vercel) below.

## Deploy on Vercel

Create a dedicated Vercel project with Vite, Node.js 22.x, and this repository’s root. Use the committed `vercel.json` for routing and the build. Set your [Vercel environment variables](https://vercel.com/docs/environment-variables) in **Production** for the live app. For staging, use a protected Preview with separate resources and secrets.

1. Connect a dedicated Neon PostgreSQL database and a private Vercel Blob store to the project. Configure `DATABASE_URL` (pooled PostgreSQL), `BLOB_READ_WRITE_TOKEN`, a 64-character hex `SETUP_TOKEN` for first-time setup, and `APP_PUBLIC_URL` set to your exact HTTPS origin (the stable `*.vercel.app` domain or a configured custom domain, without a path). Never prefix secrets with `VITE_`.
2. Initialize the new database from an authorized workstation: run `npm ci`, set `DATABASE_MIGRATION_URL` privately to the direct PostgreSQL connection URL, and run `node server/migrate-postgres.js`. Verify the database initialization and clear the connection secret from your shell. Do not enable `HM_STAGING_BOOTSTRAP`.
3. Deploy your production branch through Vercel’s Git integration, or run `vercel --prod` from a linked checkout of the revision you want. Open the stable URL and check `/api/health`. Complete first-time administrator setup privately, then verify sign-in, a persistent shopping change, and an authenticated attachment upload/download. The Vercel per-file limit is 4 MiB.
4. Maintenance jobs are not scheduled by default. Only if you enable an authorized scheduler, configure a separate `CRON_SECRET` and use the documented maintenance routes. Never restore a private household backup to a public or shared preview.

## Deploy with Docker or Portainer

Use Docker Engine with **Docker Compose v2**, or Portainer on a **Docker Standalone** endpoint that can build a Git-backed stack. The stack builds the app image from source and starts PostgreSQL 16 on its internal network; no separately installed database or publicly exposed database port is needed.

### 1. Get the source and configure the stack

```sh
git clone --branch main https://github.com/lowkokwhye/home-manager-public.git
cd home-manager-public
```

For command-line deployment, create a local `.env` file. For Portainer, enter the same keys in **Environment variables** for the stack. Use the variables in `.env.example`. Keep the same values when redeploying an existing stack.

| Variable | Value |
| --- | --- |
| `STAGING_DB_PASSWORD` | Required. A URL-safe secret; generate with `openssl rand -hex 32`. It is used directly in the internal PostgreSQL connection URL. Keep it unchanged on redeploy unless you also rotate the database password. |
| `STAGING_SETUP_TOKEN` | Required. Generate a **different** secret with `openssl rand -hex 32` for first-time setup. |
| `STAGING_PORT` | Optional. Default `3081` on the Docker host. |
| `STAGING_BIND_IP` | Optional. Default `127.0.0.1` on the Docker host. If an HTTPS proxy is on a different machine, bind to the necessary private interface and restrict access to the proxy. |
| `STAGING_PUBLIC_URL` | For proxy access, set the exact HTTPS origin, e.g. `https://home-staging.example.com`. Leave blank for direct loopback testing. |

**Remote access:** `127.0.0.1` is only reachable from the Docker host. To use the app from another device, configure an HTTPS reverse proxy to the app port and browse to the configured HTTPS origin.

### 2A. Start with Docker Compose

```sh
docker compose -p hm-staging -f compose.yaml up -d --build
docker compose -p hm-staging -f compose.yaml ps
docker compose -p hm-staging -f compose.yaml logs --tail=100 app
```

The app waits for PostgreSQL and applies the required schema automatically at startup. From the Docker host, open `http://127.0.0.1:3081`, or use your configured HTTPS origin from another device.

### 2B. Start with Portainer

1. Go to **Stacks → Add stack → Repository**. Use a new stack name, for example `home-manager`.
2. Set **Repository URL** to `https://github.com/lowkokwhye/home-manager-public.git`, **Repository reference** to `refs/heads/main` (or pin a reviewed commit for repeatable deployments), and **Compose path** to `compose.yaml`. Add repository credentials securely if needed.
3. Add the staging environment variables above and click **Deploy the stack**.
4. Open the app container logs and verify schema initialization. If the endpoint cannot build from a Git stack, use Docker Compose on the host; this branch does not assume a public prebuilt image.

### 3. Verify, update and back up

- Check `/api/health`, then open the app and enter the setup token to create the first administrator if the database is empty. Test sign-in, a shopping update, and an attachment upload/download.
- Named volumes `postgres_data`, `announcement_uploads`, and `howto_uploads` persist on the Docker host. Actual files are not stored in PostgreSQL; PostgreSQL stores their metadata and links. Do not use `down -v` on a stack whose data you want to keep.
- For a source update, back up first, then use `git pull --ff-only` and run the same `docker compose … up -d --build` command. In Portainer, pull/redeploy the same stack and branch; do not create new volumes.
- Back up the **database and both attachment stores together**. See [portable backup and restore](docs/staging.md#portable-backups) for export and restore steps.


## Upgrade an existing PostgreSQL installation

Take a PostgreSQL backup and back up both upload volumes. Redeploy the **same** project/Portainer stack and keep its current settings. If it already uses `compose.staging.yaml`, keep that path; it is equivalent to `compose.yaml` in v1.55.0. Check that the three named Docker volumes still match the previous deployment before opening the app to users. Never use `down -v` for an upgrade.

## Security

- **Passwords are hashed, not encrypted.** Home Manager stores a salted Argon2id hash in PostgreSQL, not the original password. The app verifies what you type against the hash. An administrator can reset a password but cannot retrieve it. If the database is stolen, weak passwords can still be guessed offline, so use a strong, unique password.
- **Free text stays text.** Announcement text, comments, and shopping notes are displayed as plain text, not interpreted as HTML or JavaScript. Database queries pass user input as separate parameters, so typed text is not executed as SQL. These protections apply to text entered by household members and administrators alike.
- **Oversized input is rejected.** The server caps JSON request bodies at 16 KB and checks individual field lengths. For example, announcement comments are limited to 1,000 characters and shopping notes to 500. These limits help prevent oversized requests from consuming excessive resources; they are not a blanket guarantee against buffer overflows in underlying libraries.
- **Write rate limits apply per account.** There are two separate limits: 20 requests to add, edit, or delete announcement comments per 60 seconds, and 60 shopping-list write requests per 60 seconds. PostgreSQL shares these limits across app instances. Reading does not count, and requests over the limit receive HTTP 429. Sign-in is throttled separately per app process; for an internet-facing or multi-instance deployment, add rate limiting at your reverse proxy or hosting provider.

For HTTPS, session cookies, and deployment recommendations, see [Security hardening](docs/security-hardening.md).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Vercel says staging services are not configured | Ensure `DATABASE_URL` and `BLOB_READ_WRITE_TOKEN` are present in the environment you deployed to and `APP_PUBLIC_URL` matches the HTTPS origin you use. Redeploy after fixing variables. |
| Setup screen is missing | Confirm the schema is initialized, `SETUP_TOKEN` is exactly 64 hex characters, and the database has no existing users. |
| Sign-in or writes fail with an origin error | Open the hostname configured by `APP_PUBLIC_URL` or `STAGING_PUBLIC_URL`, or the selected Vercel system URL if no override is set. Do not mix deployment aliases or HTTP and HTTPS. |
| Docker keeps restarting | Read the app and PostgreSQL logs; check the staging variables and keep the database volume and password paired. |
| An upload fails | Check the 4 MiB Vercel or 10 MiB Docker limit. Verify the Blob token points to the private store, or that the Docker attachment volumes are mounted. |

## Development

Use Node.js 22. Run `npm ci`, `npm run check`, `npm test`, and `npm run build`. See [verification and backups](docs/staging.md) and [security configuration](docs/security-hardening.md).


[MIT License](LICENSE).
