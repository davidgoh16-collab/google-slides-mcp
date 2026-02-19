# Build stage
FROM node:18-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run build

# Production stage
FROM node:18-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/build ./build

# Environment variables will be injected by Cloud Run
# PORT defaults to 8080 in Cloud Run

EXPOSE 8080

CMD ["node", "build/server.js"]
