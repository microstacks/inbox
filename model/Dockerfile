# syntax=docker/dockerfile:1
# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

ARG MODEL_VARIANT=qwen2b

# Import the upstream GGUF manifest as the tag Ollama will resolve locally.
FROM scratch AS qwen4b
ADD --chmod=0644 --checksum=sha256:d8b0f5e9760cd1682034f292d7ef72ec46f432149be0df7574bf2d6e92e38c04 https://registry.ollama.ai/v2/library/qwen3.5/manifests/4b /models/manifests/registry.ollama.ai/library/qwen3.5/4b
ADD --chmod=0644 --checksum=sha256:e56a899b1540860385465756dd308c84417410b94dbc1c380adffd20a921ca60 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:e56a899b1540860385465756dd308c84417410b94dbc1c380adffd20a921ca60 /models/blobs/sha256-e56a899b1540860385465756dd308c84417410b94dbc1c380adffd20a921ca60
ADD --chmod=0644 --checksum=sha256:a9d0a3e1d8c91732a3812becd31f8d4a8ff57414903f226306069f0437e2ac50 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:a9d0a3e1d8c91732a3812becd31f8d4a8ff57414903f226306069f0437e2ac50 /models/blobs/sha256-a9d0a3e1d8c91732a3812becd31f8d4a8ff57414903f226306069f0437e2ac50
ADD --chmod=0644 --checksum=sha256:b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315 /models/blobs/sha256-b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315
ADD --chmod=0644 --checksum=sha256:50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32 /models/blobs/sha256-50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32
ADD --chmod=0644 --checksum=sha256:9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff /models/blobs/sha256-9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff

FROM scratch AS qwen2b
ADD --chmod=0644 --checksum=sha256:0689d44085e06d165161a8a9a1731344278cfb5aade63a3c3dbdb48ab54b130a https://registry.ollama.ai/v2/library/qwen3.5/manifests/2b /models/manifests/registry.ollama.ai/library/qwen3.5/2b
ADD --chmod=0644 --checksum=sha256:5ddf560e34046fd958b2576324f2a9b57d70f297afe6526958d60a23f3bfc20b https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:5ddf560e34046fd958b2576324f2a9b57d70f297afe6526958d60a23f3bfc20b /models/blobs/sha256-5ddf560e34046fd958b2576324f2a9b57d70f297afe6526958d60a23f3bfc20b
ADD --chmod=0644 --checksum=sha256:e8bf47d40c5ba68baf8f3e503ee36710da6e8641cb0a670a508cff5b3f0cfbf7 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:e8bf47d40c5ba68baf8f3e503ee36710da6e8641cb0a670a508cff5b3f0cfbf7 /models/blobs/sha256-e8bf47d40c5ba68baf8f3e503ee36710da6e8641cb0a670a508cff5b3f0cfbf7
ADD --chmod=0644 --checksum=sha256:b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315 /models/blobs/sha256-b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315
ADD --chmod=0644 --checksum=sha256:50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32 https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32 /models/blobs/sha256-50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32
ADD --chmod=0644 --checksum=sha256:9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff /models/blobs/sha256-9371364b27a52acac9d87f88bd93c9db1174d8d6ec57f6888925cdc1788871ff

FROM ${MODEL_VARIANT} AS model
FROM scratch AS qwen2b-config
ADD --chmod=0644 --checksum=sha256:0f7af3a2d4145d7e4dbc9dbab778ac7a6aee7104fb93570c047726b5a816781f https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:0f7af3a2d4145d7e4dbc9dbab778ac7a6aee7104fb93570c047726b5a816781f /config/sha256-0f7af3a2d4145d7e4dbc9dbab778ac7a6aee7104fb93570c047726b5a816781f
FROM scratch AS qwen4b-config
ADD --chmod=0644 --checksum=sha256:788a4d94bc3f431ac0cd067005be4b838a09330427962952420b05d10ecf84db https://registry.ollama.ai/v2/library/qwen3.5/blobs/sha256:788a4d94bc3f431ac0cd067005be4b838a09330427962952420b05d10ecf84db /config/sha256-788a4d94bc3f431ac0cd067005be4b838a09330427962952420b05d10ecf84db
FROM ${MODEL_VARIANT}-config AS model-config

FROM --platform=$BUILDPLATFORM alpine:3.22 AS cpu
ARG TARGETARCH
RUN apk add --no-cache bash curl tar zstd
# The official archives contain GPU libraries. Stream only the CPU files,
# and verify the whole archive checksum before copying the runtime out.
RUN bash -euo pipefail -c '\
    case "$TARGETARCH" in \
      arm64) expected=aa7e06b5683ee66c4a3ec68ea7236db43b5a5d0821f0dfe2c5a215f4462bddf4 ;; \
      amd64) expected=f7d6bdbcf71b83aa8670c4e7dc4b6936c0952fcf8b114eaf6a11cbadb9684214 ;; \
      *) exit 1 ;; \
    esac; \
    mkdir -p /runtime; \
    mkfifo /tmp/archive; \
    sha256sum </tmp/archive >/tmp/checksum & hash_pid=$!; \
    curl -4fsSL --connect-timeout 15 "https://github.com/ollama/ollama/releases/download/v0.32.5/ollama-linux-$TARGETARCH.tar.zst" \
      | tee /tmp/archive | zstd -dc \
      | tar -xf - -C /runtime --wildcards --no-wildcards-match-slash \
          bin/ollama lib/ollama/llama-server "lib/ollama/*.so*"; \
    wait "$hash_pid"; \
    read -r actual _ </tmp/checksum; \
    test "$actual" = "$expected"'

FROM ubuntu:24.04 AS runtime
LABEL org.opencontainers.image.source="https://github.com/microstacks/inbox"
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates libstdc++6 libgomp1 libopenblas0 libvulkan1 \
    && rm -rf /var/lib/apt/lists/*
COPY --link --from=cpu /runtime/bin/ollama /usr/bin/ollama
COPY --link --from=cpu /runtime/lib/ollama/ /usr/lib/ollama/
# On CPU-only hosts, skip the runner's empty warmup pass before the first request.
RUN mv /usr/lib/ollama/llama-server /usr/lib/ollama/llama-server.bin \
    && printf '%s\n' '#!/bin/sh' 'exec /usr/lib/ollama/llama-server.bin "$@" --no-warmup' \
       >/usr/lib/ollama/llama-server \
    && chmod 0755 /usr/lib/ollama/llama-server
ENV OLLAMA_MODELS=/opt/ollama/models \
    OLLAMA_HOST=0.0.0.0:11434 \
    OLLAMA_NO_CLOUD=1 \
    OLLAMA_NUM_PARALLEL=1 \
    OLLAMA_MAX_LOADED_MODELS=1 \
    OLLAMA_CONTEXT_LENGTH=2048 \
    OLLAMA_KEEP_ALIVE=5m
COPY --link --from=model /models/ /opt/ollama/models/
COPY --link --from=model-config /config/ /opt/ollama/models/blobs/
COPY --link --from=model /models/blobs/sha256-50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32 /usr/share/licenses/qwen3.5/LICENSE
ADD --link --chmod=0644 --checksum=sha256:5934ed2ce0d15154bcdb9c85203210abac0da4314af34081e36df4599f90b226 https://raw.githubusercontent.com/ollama/ollama/v0.32.5/LICENSE /usr/share/licenses/ollama/LICENSE
EXPOSE 11434
ENTRYPOINT ["/bin/ollama"]
CMD ["serve"]

FROM runtime AS smoke
ARG SMOKE_MODEL=qwen3.5:2b
RUN --network=none bash -euo pipefail -c '\
    export OLLAMA_HOST=127.0.0.1:11434 TERM=dumb; \
    ollama serve >/tmp/ollama.log 2>&1 & server=$!; \
    trap "kill $server 2>/dev/null || true" EXIT; \
    for attempt in $(seq 1 30); do \
      if ollama list 2>/dev/null | grep -F "$SMOKE_MODEL"; then break; fi; \
      kill -0 "$server" 2>/dev/null || { cat /tmp/ollama.log; exit 1; }; \
      sleep 1; \
    done; \
    ollama list | grep -F "$SMOKE_MODEL"; \
    if ! answer=$(timeout 240 ollama run "$SMOKE_MODEL" --think=false "Reply with one word: ready."); then \
      cat /tmp/ollama.log; exit 1; \
    fi; \
    test -n "$answer"'

FROM runtime AS packaged
