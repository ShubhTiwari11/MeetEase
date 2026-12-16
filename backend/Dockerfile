# syntax=docker/dockerfile:1

# ---- Build -----------------------------------------------------------------
FROM node:22-alpine AS builder
WORKDIR /app

# Install workspaces from the lockfile first for better layer caching.
COPY package.json package-lock.json ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci

COPY backend ./backend
RUN npm run build -w backend \
    && npm prune --omit=dev

# ---- Runtime ---------------------------------------------------------------
FROM node:22-alpine AS runner
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -S meetease && adduser -S meetease -G meetease

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/backend/package.json ./backend/package.json
COPY --from=builder /app/backend/dist ./backend/dist

RUN mkdir -p /app/backend/uploads && chown -R meetease:meetease /app
USER meetease
WORKDIR /app/backend

EXPOSE 4000
CMD ["node", "dist/index.js"]
