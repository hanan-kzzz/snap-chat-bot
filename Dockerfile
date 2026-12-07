FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci

# Install Playwright Chromium and its OS dependencies
RUN npx playwright install --with-deps chromium

COPY tsconfig.json ./
COPY src ./src
COPY media ./media
COPY "photos and videos" "./photos and videos"
RUN npm run build

# Persist browser login session outside the container
VOLUME ["/app/.browser-profile"]

ENV HEADLESS=true
CMD ["npm", "start"]
