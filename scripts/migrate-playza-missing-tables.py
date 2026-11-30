"""Import the six previously missing tables into the isolated Playza D1 staging DB.

GitHub Actions only (manual workflow_dispatch). Never logs row contents or secrets.
No production site/DB changes. Requires private GitHub Actions secrets.
"""
from __future__ import annotations

import base64
import datetime as dt
import decimal
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

import psycopg
from psycopg import sql

TABLES = (
    "academy_training_bookings",
    "game_payment_email_queue",
    "shop_orders",
    "academy_audit_log",
    "academy_member_ledger",
    "beach_game_sessions",
)
EXPECTED_ACCOUNT = "c1b4b0654b7ff48e96d3409b95d21d25"
EXPECTED_STAGING_DB = "ef16c8eb-6f36-40d6-8641-bc5a0787b072"


def scalar(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, decimal.Decimal):
        # Preserve exact financial precision as a SQLite text-compatible literal.
        value = str(value)
    elif isinstance(value, (dt.datetime, dt.date, dt.time, uuid.UUID)):
        value = value.isoformat() if hasattr(value, "isoformat") else str(value)
    elif isinstance(value, (bytes, memoryview)):
        value = base64.b64encode(bytes(value)).decode("ascii")
    elif isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=str)
    return "'" + str(value).replace("'", "''") + "'"


def quote(identifier: str) -> str:
    return '"' + identifier.replace('"', '""') + '"'


def cloudflare(sql_text: str):
    endpoint = (
        "https://api.cloudflare.com/client/v4/accounts/"
        + EXPECTED_ACCOUNT
        + "/d1/database/"
        + EXPECTED_STAGING_DB
        + "/query"
    )
    payload = json.dumps({"sql": sql_text}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
        data=payload,
        headers={
            "Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"],
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=40) as response:
            obj = json.load(response)
    except urllib.error.HTTPError as exc:
        # Do not echo response bodies; they may contain sensitive SQL literals.
        raise RuntimeError("D1 API HTTP error: " + str(exc.code)) from None
    if not obj.get("success") or any(not x.get("success") for x in obj.get("result", [])):
        raise RuntimeError("D1 query rejected. Check Cloudflare Worker/D1 logs privately.")
    return obj.get("result", [])


def run():
    for secret in ("SUPABASE_DATABASE_URL", "CLOUDFLARE_API_TOKEN"):
        if not os.environ.get(secret):
            raise RuntimeError("Missing configured GitHub Actions secret: " + secret)

    if os.environ.get("CLOUDFLARE_ACCOUNT_ID") != EXPECTED_ACCOUNT:
        raise RuntimeError("Unexpected Cloudflare account. Refusing to proceed.")
    if os.environ.get("CLOUDFLARE_D1_DATABASE_ID") != EXPECTED_STAGING_DB:
        raise RuntimeError("Destination must be the isolated Playza staging D1.")

    # Data is read inside a single repeatable-read snapshot of the live source.
    with psycopg.connect(os.environ["SUPABASE_DATABASE_URL"], connect_timeout=15) as conn:
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            for table in TABLES:
                with conn.cursor() as cursor:
                    cursor.execute(sql.SQL("SELECT * FROM public.{}").format(sql.Identifier(table)))
                    names = [column.name for column in cursor.description]
                    transferred = 0
                    while True:
                        rows = cursor.fetchmany(10)
                        if not rows:
                            break
                        values = [
                            "(" + ", ".join(scalar(value) for value in row) + ")"
                            for row in rows
                        ]
                        statement = (
                            "INSERT OR REPLACE INTO "
                            + quote(table)
                            + " ("
                            + ", ".join(quote(name) for name in names)
                            + ") VALUES "
                            + ", ".join(values)
                            + ";"
                        )
                        cloudflare(statement)
                        transferred += len(rows)

                count = cloudflare("SELECT COUNT(*) AS count FROM " + quote(table))
                destination_count = count[0]["results"][0]["count"]
                # Check total counts, but never print row contents or sensitive values.
                if destination_count != transferred:
                    raise RuntimeError(
                        table + ": source and destination counts differ. "
                        "Review the staging DB and rerun after reconciliation."
                    )
                print(f"Verified {table}: {transferred} rows", flush=True)
    print("Staging-only import complete. No production cutover performed.")


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:
        # Never print an exception from psycopg/urllib that may include a connection URL or row content.
        print("Migration did not complete. Review the private workflow run; secrets and row contents are not logged.", file=sys.stderr)
        sys.exit(1)
