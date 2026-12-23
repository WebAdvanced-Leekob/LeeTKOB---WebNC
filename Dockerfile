FROM node:20-alpine AS install
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM install AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:20-alpine AS run
ARG APP_COMMIT_HASH=dev
ENV NODE_ENV=production
ENV APP_COMMIT_HASH=${APP_COMMIT_HASH}
WORKDIR /app
# The existing runner launches isolated containers through the Docker daemon.
RUN apk add --no-cache docker-cli
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node public ./public
RUN mkdir -p /app/.leetkob-data && chown node:node /app/.leetkob-data
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
