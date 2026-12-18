# REWIND API (apps/api). Railway builds this file automatically. The web app deploys to Vercel instead.
FROM node:22-slim AS build
WORKDIR /app
ENV CI=true
RUN npm install -g pnpm@10.19.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps/api ./apps/api
# Manifest only: the lockfile covers the web app, but its dependencies are not installed here.
COPY apps/web/package.json ./apps/web/package.json
RUN pnpm install --frozen-lockfile --filter rewind --filter "@rewind/api..."
RUN pnpm --filter "@rewind/api..." run build
# Reinstall without dev dependencies for the runtime image.
RUN rm -rf node_modules packages/*/node_modules apps/*/node_modules \
  && pnpm install --prod --frozen-lockfile --filter "@rewind/api..."

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app ./
COPY memories ./memories
COPY --chown=node:node experiments ./experiments
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/main.js"]
