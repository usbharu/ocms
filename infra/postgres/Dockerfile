FROM groonga/pgroonga:4.1.1-alpine-17
# renovate: datasource=github-releases depName=pgvector/pgvector
ARG PGVECTOR_VERSION=0.8.7
ARG PGVECTOR_SHA256=cac0b10c360f05b2d521200105ba3697e773d4cd3731f5a915a7e37ebe0bea85
RUN apk add --no-cache --virtual .vector-build build-base wget \
 && wget -qO /tmp/vector.tar.gz "https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz" \
 && echo "${PGVECTOR_SHA256}  /tmp/vector.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/vector.tar.gz -C /tmp \
 && cd "/tmp/pgvector-${PGVECTOR_VERSION}" \
 && make OPTFLAGS='' with_llvm=no \
 && make install with_llvm=no \
 && rm -rf "/tmp/pgvector-${PGVECTOR_VERSION}" /tmp/vector.tar.gz \
 && apk del .vector-build
