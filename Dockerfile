FROM node:24-alpine

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY public ./public

RUN mkdir -p /app/data

ENV NODE_ENV=production

EXPOSE 8080

CMD ["node", "server.js"]
