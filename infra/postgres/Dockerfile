FROM golang:1.27-alpine AS gosu-build
# renovate: datasource=github-releases depName=tianon/gosu
ARG GOSU_VERSION=1.20
ARG GOSU_SHA256=207a2045e890d3ca3326027c5f585733085960b401a49dbc00e3bb628c054cf8
RUN set -eu; \
    wget -qO /tmp/gosu.tar.gz "https://github.com/tianon/gosu/archive/refs/tags/${GOSU_VERSION}.tar.gz"; \
    echo "${GOSU_SHA256}  /tmp/gosu.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/gosu.tar.gz -C /tmp; \
    cd "/tmp/gosu-${GOSU_VERSION}"; \
    go get golang.org/x/sys@v0.51.0 github.com/moby/sys/user@v0.5.1; \
    CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o /tmp/gosu .; \
    chmod 0755 /tmp/gosu

FROM groonga/pgroonga:4.1.1-alpine-17
COPY --from=gosu-build /tmp/gosu /usr/local/bin/gosu
# renovate: datasource=github-releases depName=pgvector/pgvector
ARG PGVECTOR_VERSION=0.8.7
ARG PGVECTOR_SHA256=cac0b10c360f05b2d521200105ba3697e773d4cd3731f5a915a7e37ebe0bea85
RUN apk upgrade --no-cache \
 && apk add --no-cache --virtual .vector-build build-base wget \
 && wget -qO /tmp/vector.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz" \
 && echo "${PGVECTOR_SHA256}  /tmp/vector.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/vector.tar.gz -C /tmp \
 && cd "/tmp/pgvector-${PGVECTOR_VERSION}" \
 && make OPTFLAGS='' with_llvm=no \
 && make install with_llvm=no \
 && rm -rf "/tmp/pgvector-${PGVECTOR_VERSION}" /tmp/vector.tar.gz \
 && apk del .vector-build
