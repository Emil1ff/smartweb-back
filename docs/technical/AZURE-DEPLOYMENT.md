# Azure demo deployment

This deployment runs the NestJS API, PostgreSQL and Redis on one Ubuntu VM. Only
HTTP port 80 and administrative SSH port 22 are exposed. PostgreSQL and Redis
remain inside the Docker network.

## Target VM

- Ubuntu Server 24.04 LTS
- `B1ms` (1 vCPU, 2 GiB RAM) or another VM with at least 2 GiB RAM
- 30 GiB Standard SSD
- Inbound ports: SSH (22) and HTTP (80)
- Azure spending limit must remain enabled

## First deployment

Install Git and Docker on the VM, copy or clone the repository, and enter the
backend directory. Then create the production environment file:

```bash
cp .env.production.example .env.production
nano .env.production
```

Replace every `REPLACE_...` and `SERVER_PUBLIC_IP` value. Generate secrets on
the VM with:

```bash
openssl rand -hex 32
```

Start the stack:

```bash
PUBLIC_IP=SERVER_PUBLIC_IP bash scripts/deploy-azure.sh
docker compose -f docker-compose.prod.yml logs -f app
```

Verify these URLs:

```text
http://SERVER_PUBLIC_IP/api/az
http://SERVER_PUBLIC_IP/docs
```

## Updates

After copying or pulling a new version:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The application container runs `prisma migrate deploy` before NestJS starts.
Do not use `prisma db push` in production.

## Operations

```bash
# Status
docker compose -f docker-compose.prod.yml ps

# Application logs
docker compose -f docker-compose.prod.yml logs --tail=200 app

# Stop without deleting database data
docker compose -f docker-compose.prod.yml down

# Destructive: also deletes PostgreSQL and Redis volumes
docker compose -f docker-compose.prod.yml down -v
```

Never commit `.env.production`. Add HTTPS and a domain before enabling Google
OAuth in a public environment.
