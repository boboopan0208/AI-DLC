#!/bin/sh
set -eu

: "$POSTGRES_HOST" "$POSTGRES_DB" "$POSTGRES_USER" "$POSTGRES_PASSWORD"
: "$DLC_ADMIN_PASSWORD"
export PGPASSWORD="$POSTGRES_PASSWORD"

psql_dlc() {
    psql -X -w -h "$POSTGRES_HOST" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 "$@"
}

if [ "$(psql_dlc -Atc "SELECT to_regclass('public.system_users') IS NOT NULL")" = f ]; then
    if [ "${#DLC_ADMIN_PASSWORD}" -lt 4 ] || [ "${#DLC_ADMIN_PASSWORD}" -gt 16 ]; then
        echo 'DLC_ADMIN_PASSWORD must be 4 to 16 characters for the upstream login endpoint.' >&2
        exit 1
    fi
    psql_dlc --single-transaction -f /dlc/bootstrap/yudao-seed.sql -f /dlc/bootstrap/bootstrap.sql
fi
if [ "$(psql_dlc -Atc "SELECT to_regclass('public.qrtz_locks') IS NOT NULL")" = f ]; then
    psql_dlc -f /dlc/bootstrap/quartz.sql
fi
for migration in /dlc/migrations/*.sql; do
    psql_dlc -q -f "$migration"
done
