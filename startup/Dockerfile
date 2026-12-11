# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

ARG BASE_IMAGE=microstacks/inbox-zero@sha256:1b0f813e83226fcd418d5a869773f0a9dd3a9946e3e3ba1dc60a4f1b437006d7
FROM ${BASE_IMAGE} AS inbox

FROM --platform=$BUILDPLATFORM ${BASE_IMAGE} AS prepare
COPY runtime-config.mjs /work/runtime-config.mjs
# Only the changed files and the index go into the output layer.
RUN --mount=type=bind,from=inbox,source=/app,target=/inbox \
    node /work/runtime-config.mjs prepare /inbox /delta

FROM inbox
COPY --from=prepare /delta/ /app/
COPY runtime-config.mjs /app/docker/scripts/inbox-runtime-config.mjs
COPY --chmod=755 replace-next-public-placeholders.sh /app/docker/scripts/
