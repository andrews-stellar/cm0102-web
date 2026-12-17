# The lobby and relay of online play in the browser (web/online.mjs). Its own app, cm0102-online, so that a deploy of
# the site never cuts a running game. Built from the stage folder that web/deploy/online/stage.mjs makes (the app's
# files and its node_modules, installed on the host), so the build needs no network (web/deploy/README.md, "Online
# play's relay").
FROM node:22-slim
WORKDIR /app
ENV PORT=8080 NODE_ENV=production
EXPOSE 8080
COPY node_modules/ /app/node_modules/
COPY package.json online.mjs onlinepass.mjs onlinefilter.mjs onlinepc.mjs levels.mjs early.mjs features.js /app/
USER node
CMD ["node", "online.mjs"]
