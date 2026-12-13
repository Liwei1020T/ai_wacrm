# syntax=docker/dockerfile:1

# ---------------------------------------------------------------
# Stage 1 — install dependencies (cached until package*.json change)
# ---------------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS conversation-worker
COPY --chown=node:node scripts/worker-health.mjs ./scripts/
COPY --chown=node:node src/lib/ai/reception.ts src/lib/ai/context.ts src/lib/ai/defaults.ts src/lib/ai/types.ts src/lib/ai/conversation-worker.ts src/lib/ai/agent-turn.ts src/lib/ai/confirmation-template.ts src/lib/ai/coach-worker.ts src/lib/ai/hermes-reply.ts src/lib/ai/run-conversation-worker.ts src/lib/ai/outbound-worker.ts src/lib/ai/test-question-worker.ts src/lib/ai/knowledge-search.ts src/lib/ai/usage.ts src/lib/ai/pending-media.ts src/lib/ai/voice.ts src/lib/ai/typing.ts ./src/lib/ai/
# hermes-reply.ts puts these into the system prompt.
COPY --chown=node:node hermes/skills ./hermes/skills
COPY --chown=node:node src/lib/whatsapp/meta-ai-send.ts src/lib/whatsapp/meta-text.ts src/lib/whatsapp/encryption.ts src/lib/whatsapp/wa-identity.ts src/lib/whatsapp/phone-utils.ts src/lib/whatsapp/waha-send.ts src/lib/whatsapp/meta-coach-send.ts src/lib/whatsapp/waha-events.ts src/lib/whatsapp/waha-guard.ts ./src/lib/whatsapp/
COPY --chown=node:node src/lib/media/chat-media.ts ./src/lib/media/
USER node
CMD ["node", "--experimental-strip-types", "src/lib/ai/run-conversation-worker.ts"]

# ---------------------------------------------------------------
# Stage 2 — build
#
# NEXT_PUBLIC_* values are inlined into the client bundle at build
# time, so they must be provided as build args (docker-compose.yml
# forwards them from .env.local). Server-only secrets (service role
# key, ENCRYPTION_KEY, META_APP_SECRET, ...) are read at runtime and
# must NOT be baked into the image.
# ---------------------------------------------------------------
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_LOCALE=en
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_APP_LOCALE=$NEXT_PUBLIC_APP_LOCALE \
    NEXT_TELEMETRY_DISABLED=1

RUN npm run build

# ---------------------------------------------------------------
# Stage 3 — minimal runtime (standalone output)
# ---------------------------------------------------------------
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN addgroup -S nextjs && adduser -S nextjs -G nextjs

COPY --from=builder --chown=nextjs:nextjs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nextjs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nextjs /app/public ./public

USER nextjs
EXPOSE 3000
CMD ["node", "server.js"]
