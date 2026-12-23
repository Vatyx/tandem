FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs index.html ./
ENV HOST=0.0.0.0
USER node
CMD ["node", "server.mjs"]
