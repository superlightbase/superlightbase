# Build the release binaries with sh scripts/build-core.sh first.
# The database client tools must match the server major version.
FROM postgres:17-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7
ARG TARGETARCH
COPY --chmod=0555 bin/slb-linux-${TARGETARCH} /usr/local/bin/slb
WORKDIR /opt/slb
COPY --chmod=0444 deploy/core.json slb.json
COPY --chown=postgres:postgres deploy/state/ /srv/slb/
USER postgres
ENTRYPOINT ["/usr/local/bin/slb"]
CMD ["start"]
HEALTHCHECK --interval=15s --timeout=4s --start-period=15s --retries=3 CMD ["slb","healthcheck"]
