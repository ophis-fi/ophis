FROM docker.io/library/nginx:stable-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682
RUN apk add --no-cache --upgrade busybox=1.37.0-r35 busybox-binsh=1.37.0-r35 ssl_client=1.37.0-r35 zlib=1.4-r0
COPY --chmod=0444 nginx.conf /etc/nginx/nginx.conf
USER 101:101
HEALTHCHECK --interval=30s --timeout=5s CMD ["wget", "-q", "-T", "3", "-O", "/dev/null", "--header", "Host: hyperevm.ophis.fi", "http://127.0.0.1:8080/api/v1/version"]
ENTRYPOINT ["nginx"]
CMD ["-g", "daemon off;"]
