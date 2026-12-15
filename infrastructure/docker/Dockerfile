# syntax=docker/dockerfile:1
FROM node:22.23.2-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS builder
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json tsconfig.json .npmrc ./
# Corepack honours the single packageManager pin in package.json (no duplicated version + no global npm trust).
RUN corepack enable
COPY packages ./packages
COPY services ./services
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22.23.2-slim@sha256:48e4b67d85f87bd551df43704e24d252f56cc5f8e9718841aace50f19948f0f9 AS runner
WORKDIR /app
ENV NODE_ENV=production
# Inside the container the network namespace is the isolation boundary; bind all
# interfaces so Docker's published-port forwarding (which targets the container
# IP) can reach the app. Publish as 127.0.0.1:<port>:3978 on the host to keep
# host-side exposure loopback-only.
ENV HERMES365_HOST=0.0.0.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
RUN corepack enable
COPY packages ./packages
COPY services ./services
COPY apps/web ./apps/web
RUN pnpm install --prod --frozen-lockfile --filter @hermes365/integration...
COPY --from=builder /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=builder /app/packages/auth/dist ./packages/auth/dist
COPY --from=builder /app/packages/persistence/dist ./packages/persistence/dist
COPY --from=builder /app/packages/hermes-client/dist ./packages/hermes-client/dist
COPY --from=builder /app/packages/microsoft-graph/dist ./packages/microsoft-graph/dist
COPY --from=builder /app/packages/project-management/dist ./packages/project-management/dist
COPY --from=builder /app/packages/teams-adapter/dist ./packages/teams-adapter/dist
COPY --from=builder /app/packages/ui/dist ./packages/ui/dist
COPY --from=builder /app/services/integration/dist ./services/integration/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
RUN groupadd --system hermes365 && useradd --system --gid hermes365 --home-dir /home/hermes365 hermes365 \
  && mkdir -p /home/hermes365/.hermes365 \
  && chown -R hermes365:hermes365 /app /home/hermes365
USER hermes365
EXPOSE 3978 3979
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3978/healthz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "services/integration/dist/index.js"]
