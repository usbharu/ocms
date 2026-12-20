FROM node:26-alpine AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
ARG OCMS_VERSION
RUN npm run build

FROM golang:1.27-alpine AS go
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ cmd/
COPY internal/ internal/
RUN CGO_ENABLED=0 go build -trimpath -o /ocms ./cmd/ocms

FROM alpine:3.25 AS app-base
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates && adduser -D -u 10001 app
COPY --from=go --chown=app:app /ocms /usr/local/bin/ocms
COPY --from=web --chown=app:app /web/dist /app/web
COPY --chown=app:app migrations/ /app/migrations/
USER app
ENV WEB_DIR=/app/web MIGRATIONS_DIR=/app/migrations
ENTRYPOINT ["ocms"]

FROM app-base AS worker
USER root
RUN apk add --no-cache ffmpeg poppler-utils tesseract-ocr tesseract-ocr-data-eng tesseract-ocr-data-jpn chromaprint espeak-ng font-dejavu
USER app

FROM app-base AS app
