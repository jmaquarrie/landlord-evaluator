# Builds the web app and runs the API server, which also serves the built app.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG VITE_API_URL=same-origin
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
# Free OCR for photos and scanned PDFs (domain/ocr.js). Remove to make the image smaller.
RUN apk add --no-cache tesseract-ocr tesseract-ocr-data-eng poppler-utils
ENV NODE_ENV=production PORT=8787 ATTACHMENTS_DIR=/data/attachments
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src/lib ./src/lib
COPY --from=build /app/connectors ./connectors
EXPOSE 8787
VOLUME /data
CMD ["node", "server/src/index.js"]
