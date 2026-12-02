FROM node:22-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir -p data && chown node:node data
COPY src/ src/
COPY scripts/ scripts/
COPY knowledge.example.json ./
USER node
EXPOSE 4100
CMD ["node", "src/server.mjs", "--webhook-only"]
