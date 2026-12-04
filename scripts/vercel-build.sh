set -eu
if [ "${HM_STAGING_BOOTSTRAP:-0}" = 1 ]; then
  test "${VERCEL_ENV:-}" = preview
  test "${VERCEL_GIT_COMMIT_REF:-}" = feature/v1.5.0
  DATABASE_MIGRATION_URL="${DATABASE_URL_UNPOOLED:-}" node server/migrate-postgres.js
fi
VITE_HM_SERVERLESS=1 npm run build
