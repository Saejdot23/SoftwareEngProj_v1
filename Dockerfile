# UniVerse — single deployable image (P1-11).
#
# Builds the client, installs production server dependencies, and serves both
# from one Node process. One artifact for staging means the API and the bundle
# cannot drift apart between deploys.

# ---- Stage 1: build the client ----------------------------------------------
FROM node:20-alpine AS client-build

WORKDIR /build/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# ---- Stage 2: runtime -------------------------------------------------------
FROM node:20-alpine AS runtime

ENV NODE_ENV=production
WORKDIR /app

# Server dependencies only. mongodb-memory-server is a devDependency, so
# --omit=dev keeps a ~200MB mongod download out of the image; production must
# therefore supply a real MONGODB_URI.
COPY server/package.json server/package-lock.json ./server/
RUN cd server && npm ci --omit=dev

COPY server/ ./server/
COPY --from=client-build /build/client/dist ./client/dist

# Run unprivileged.
RUN addgroup -S universe && adduser -S universe -G universe && chown -R universe:universe /app
USER universe

EXPOSE 5000
ENV CLIENT_DIST_PATH=/app/client/dist

# The image is healthy only when the API can reach the database, so the probe
# checks /health rather than just the port.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

WORKDIR /app/server
CMD ["node", "src/server.js"]
