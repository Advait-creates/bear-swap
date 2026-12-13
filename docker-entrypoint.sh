#!/bin/sh
# Docker sets HOSTNAME to the container id. Next reads HOSTNAME as the
# address to bind, so this pins the server to every interface.
set -eu
mkdir -p /app/data
chown nextjs:nodejs /app/data
export HOSTNAME=0.0.0.0
exec runuser -u nextjs -- "$@"
