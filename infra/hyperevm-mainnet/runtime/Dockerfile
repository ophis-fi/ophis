# Build with the five stripped binaries. Keep the signed package database for scanning.
FROM cgr.dev/chainguard/wolfi-base@sha256:046a67617955321254c25dcffa15f1e0d237249e244286edebf0e3a4ea526a22 AS libs
RUN mkdir -p /runtime/etc/apk && cp -R /etc/apk/keys /etc/apk/repositories /runtime/etc/apk/ && \
    apk --initdb --no-scripts --no-cache --root /runtime add \
      wolfi-baselayout=20230201-r31 glibc=2.44-r40 libgcc=16.2.0-r5 \
      ca-certificates-bundle=20261118-r0 libssl3=3.6.5-r5 libcrypto3=3.6.5-r5 && \
    /usr/bin/ldconfig -r /runtime
FROM scratch AS base
COPY --from=libs /runtime /
USER 10001:10001
ENV RAYON_NUM_THREADS=1 TOKIO_WORKER_THREADS=1
ENTRYPOINT ["/service"]

FROM base AS driver
COPY --chmod=0555 driver /service

FROM base AS solvers
COPY --chmod=0555 solvers /service

FROM base AS autopilot
COPY --chmod=0555 autopilot /service

FROM base AS orderbook
COPY --chmod=0555 orderbook /service

FROM base AS refunder
COPY --chmod=0555 refunder /service
