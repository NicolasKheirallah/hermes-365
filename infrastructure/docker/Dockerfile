FROM node:22-slim AS builder
WORKDIR /app
RUN npm install -g pnpm@10
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .npmrc ./
COPY packages ./packages
COPY services ./services
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile && pnpm build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/services/integration ./services/integration
COPY --from=builder /app/apps/web/dist ./apps/web/dist
EXPOSE 3978
CMD ["node", "services/integration/dist/index.js"]
