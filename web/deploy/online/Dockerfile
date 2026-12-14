# The lobby and relay of online play in the browser (web/online.mjs). Its own app, cm0102-online, so that a deploy of
# the site never cuts a running game. Built from web/: fly deploy --config deploy/online/fly.toml (web/deploy/README.md,
# "Online play's relay").
FROM node:22-slim
WORKDIR /app
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
COPY deploy/online/package.json /app/package.json
RUN npm install --omit=dev --no-audit --no-fund
COPY online.mjs onlinepass.mjs onlinefilter.mjs levels.mjs early.mjs features.js /app/
USER node
CMD ["node", "online.mjs"]
