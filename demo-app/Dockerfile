# Fernleaf Supply demo store. Build from the repository root:
#   docker build -f demo-app/Dockerfile .
# APP_VERSION (1|2) and PLANTED_BUG (0|1) pick the variant at run time.

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY demo-app/package.json demo-app/
RUN npm ci --workspace demo-app --include-workspace-root --ignore-scripts
COPY tsconfig.base.json ./
COPY demo-app/tsconfig.build.json demo-app/
COPY demo-app/src demo-app/src
RUN npm run build -w demo-app

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 APP_VERSION=1 PLANTED_BUG=0
COPY package.json package-lock.json ./
COPY demo-app/package.json demo-app/
RUN npm ci --workspace demo-app --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/demo-app/dist demo-app/dist
COPY demo-app/public demo-app/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=10 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "demo-app/dist/main.js"]
