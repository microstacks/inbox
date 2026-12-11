#!/bin/sh
# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1
set -eu
exec node /app/docker/scripts/inbox-runtime-config.mjs runtime /app
