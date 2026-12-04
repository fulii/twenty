# The backup service's image: the database's own Postgres, with age and rclone
# (static binaries) copied in, so cross-building it for linux/arm64 runs
# nothing emulated. Rebuilt when this file changes (lib.sh, backup_tag).

FROM --platform=$BUILDPLATFORM docker.io/library/busybox:1.38.0-musl@sha256:80e38f9a1b39188b8bdb28879178edb322a4402b081a9aedda1924609decd6f6 AS age
ADD --checksum=sha256:6b8dc4333c53a5a57c9e5834e3a48f92605d7154014cd07269ff3327db5d37f4 \
  https://github.com/FiloSottile/age/releases/download/v1.3.2/age-v1.3.2-linux-arm64.tar.gz /age.tar.gz
RUN tar -xzf /age.tar.gz -C / age/age

FROM docker.io/rclone/rclone:1.75.2@sha256:2687085f718d3c628f7fdfb77c52a1d344332aed543110bb88088f2c70d43eb5 AS rclone

FROM docker.io/library/postgres:16.16-trixie@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
COPY --from=age /age/age /usr/local/bin/age
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
