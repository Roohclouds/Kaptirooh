# ROOH backend (server.ts) for an external host such as Render, Railway or Fly.io.
# node:sqlite requires Node 22.5+.
FROM node:22-slim

WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Mount a persistent volume here so the SQLite database and session secret survive restarts.
VOLUME ["/app/data"]

CMD ["npx", "tsx", "server.ts"]
