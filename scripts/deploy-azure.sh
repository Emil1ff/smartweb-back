#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${PUBLIC_IP:-}" ]]; then
  echo "PUBLIC_IP is required." >&2
  exit 1
fi

cd "$(dirname "$0")/.."

if [[ ! -f .env.production ]]; then
  db_password="$(openssl rand -hex 24)"
  jwt_access="$(openssl rand -hex 32)"
  jwt_refresh="$(openssl rand -hex 32)"
  two_factor="$(openssl rand -hex 32)"
  file_signing="$(openssl rand -hex 32)"
  platform_secrets="$(openssl rand -hex 32)"
  email_delivery_hash="$(openssl rand -hex 32)"

  sed \
    -e "s|SERVER_PUBLIC_IP|${PUBLIC_IP}|g" \
    -e "s|REPLACE_WITH_RANDOM_DATABASE_PASSWORD|${db_password}|g" \
    -e "s|REPLACE_WITH_AT_LEAST_32_RANDOM_CHARACTERS|${jwt_access}|g" \
    -e "s|REPLACE_WITH_ANOTHER_32_RANDOM_CHARACTERS|${jwt_refresh}|g" \
    -e "s|REPLACE_WITH_EXACTLY_64_HEXADECIMAL_CHARACTERS|${two_factor}|g" \
    -e "s|REPLACE_WITH_FILE_SIGNING_SECRET|${file_signing}|g" \
    -e "s|REPLACE_WITH_PLATFORM_SECRETS_64_HEX|${platform_secrets}|g" \
    -e "s|REPLACE_WITH_EMAIL_DELIVERY_64_HEX|${email_delivery_hash}|g" \
    .env.production.example > .env.production
  chmod 600 .env.production
fi

# Existing installations predate the privacy-preserving delivery ledger. Give
# each environment its own key without ever echoing that key to deployment
# output. Existing configured values are never rotated implicitly.
if ! grep -q '^EMAIL_DELIVERY_HASH_KEY=' .env.production; then
  email_delivery_hash="$(openssl rand -hex 32)"
  {
    printf '\n# Email delivery HMAC key; generated during the deployment upgrade.\n'
    printf 'EMAIL_DELIVERY_HASH_KEY=%s\n' "${email_delivery_hash}"
  } >> .env.production
  chmod 600 .env.production
fi

if ! grep -q '^EMAIL_DELIVERY_HASH_KEY_VERSION=' .env.production; then
  printf 'EMAIL_DELIVERY_HASH_KEY_VERSION=1\n' >> .env.production
fi

if ! grep -q '^EMAIL_DELIVERY_HASH_PREVIOUS_KEYS=' .env.production; then
  printf 'EMAIL_DELIVERY_HASH_PREVIOUS_KEYS={}\n' >> .env.production
fi

chmod 600 .env.production

if ! grep -Eq '^EMAIL_DELIVERY_HASH_KEY=[[:xdigit:]]{64}$' .env.production; then
  echo 'EMAIL_DELIVERY_HASH_KEY must be an unquoted 64-hex secret.' >&2
  exit 1
fi

docker compose -f docker-compose.prod.yml config --quiet
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
