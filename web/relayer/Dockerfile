# BLOODLOCK relayer image. Build context = web/ (see web/fly.toml). The key is NOT in the image:
# it comes from the RELAYER_PRIVATE_KEY secret at runtime (fly secrets set RELAYER_PRIVATE_KEY=…).
FROM node:22-alpine
WORKDIR /app
COPY relayer/package.json relayer/
RUN cd relayer && npm install --omit=dev --no-audit --no-fund
COPY relayer/core.mjs relayer/server.mjs relayer/
COPY src/chain/deployment.json src/chain/BloodlockAccount.abi.json src/chain/BloodlockLadder.abi.json src/chain/BloodlockVersus.abi.json src/chain/
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
CMD ["node", "relayer/server.mjs"]
