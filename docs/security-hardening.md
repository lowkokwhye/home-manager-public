# Home Manager security

## HTTPS and proxies

Set the exact public HTTPS origin, including any non-default port and with no path. For the included Docker/Portainer Compose stack, set `STAGING_PUBLIC_URL`; Compose maps it to the application’s `APP_PUBLIC_URL`. For Vercel Preview, the app uses the deployment’s branch hostname unless you set `APP_PUBLIC_URL` explicitly.

For example, use `https://home.example.com`. Open the same origin in the browser. This enables secure session cookies and lets the server reject authenticated writes or sign-ins from an unexpected origin. Leave `TRUSTED_PROXY_IP` unset when a public origin is configured.

Expose only the HTTPS reverse proxy. Do not expose PostgreSQL, Portainer, Synology DSM management, or the internal application port directly to the internet.

## Accounts and passwords

Create the first administrator through the app’s setup screen after running the PostgreSQL migration, using the configured setup token. Once an account exists, initial setup is no longer available. Household administrators manage membership; there is no public self-registration.

Passwords are salted and hashed with Argon2id. They can be reset, not retrieved. The app stores only hashes of session tokens in PostgreSQL and sends the token in an HttpOnly, SameSite=Lax cookie with Secure enabled for HTTPS. Password changes or administrator resets revoke affected sessions.

## Request and content protections

- Authenticated mutations check the browser’s origin and the user’s household membership.
- Announcement text, comments, and shopping notes are treated as text and stored through parameterized database queries. Request size and field lengths are capped.
- Comment writes and shopping writes have separate per-account PostgreSQL rate limits that work across app instances. Normal reads do not count against these limits.
- Sign-in throttling remains per process. If running multiple replicas or exposing the app publicly, add suitable proxy or edge rate limits.
- HTTP headers restrict script sources, block framing, and prevent unsafe type sniffing. The health endpoint returns status only.

Keep the host and dependencies patched. Back up PostgreSQL and both attachment stores, keep backups private, and test a restore on an isolated stack. See [verification and backups](staging.md).
