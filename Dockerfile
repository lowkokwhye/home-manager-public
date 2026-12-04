FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY src ./src
COPY public ./public
RUN npm run build
FROM node:22-alpine
ENV NODE_ENV=production PORT=3080
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
COPY scripts/portable-snapshot.js ./scripts/portable-snapshot.js
COPY migrations/postgresql ./migrations/postgresql
COPY --from=build /app/dist ./dist
# Synology ZIP extraction can produce mode 711; ensure the unprivileged node user can read app files.
RUN chmod -R a+rX /app/server /app/scripts /app/dist /app/migrations \
    && mkdir -p /app/uploads/announcements /app/uploads/howtos \
    && chown -R node:node /app/uploads
USER node
EXPOSE 3080
CMD ["node","server/index.js"]
