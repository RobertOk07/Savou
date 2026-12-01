"""Load the reviewed snapshot and grant the API read-only access."""
import argparse
import json
import os
from pathlib import Path
import re

import oracledb

from backend.catalogue import identifier, snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("credentials", type=Path, help="Private bootstrap directory")
    args = parser.parse_args()
    private = args.credentials

    def secret(name):
        return (private / name).read_text().strip()

    reader_password = secret("reader-password")
    if not re.fullmatch(r"[A-Za-z0-9!]{16,30}", reader_password):
        raise ValueError("Unexpected reader password format")

    options = {
        "dsn": os.environ.get("SAVOU_CATALOGUE_DSN", "savoucat_low"),
        "config_dir": str(private),
        "wallet_location": str(private),
        "wallet_password": secret("adb-wallet-password"),
    }
    with oracledb.connect(user="admin", password=secret("adb-admin"), **options) as db:
        with db.cursor() as cursor:
            cursor.execute("SELECT table_name FROM user_tables WHERE table_name = 'SAVOU_CATALOGUE'")
            if cursor.fetchone() is None:
                cursor.execute("""
                    CREATE TABLE savou_catalogue (
                        id VARCHAR2(160) PRIMARY KEY,
                        category VARCHAR2(40) NOT NULL,
                        status VARCHAR2(20) NOT NULL,
                        payload CLOB NOT NULL CHECK (payload IS JSON)
                    )
                """)
                cursor.execute("CREATE INDEX savou_catalogue_category ON savou_catalogue (category, status)")
            cursor.execute("SELECT username FROM all_users WHERE username = 'SAVOU_READER'")
            if cursor.fetchone() is None:
                cursor.execute(f'CREATE USER SAVOU_READER IDENTIFIED BY "{reader_password}"')
            cursor.execute("GRANT CREATE SESSION TO SAVOU_READER")
            cursor.execute("GRANT SELECT ON savou_catalogue TO SAVOU_READER")
            cursor.executemany("""
                MERGE INTO savou_catalogue dest
                USING (SELECT :id id, :category category, :status status, :payload payload FROM dual) src
                ON (dest.id = src.id)
                WHEN MATCHED THEN UPDATE SET dest.category = src.category,
                    dest.status = src.status, dest.payload = src.payload
                WHEN NOT MATCHED THEN INSERT (id, category, status, payload)
                    VALUES (src.id, src.category, src.status, src.payload)
            """, [
                {"id": identifier(row["brand"] + row.get("variant", row["model"])), "category": row["category"], "status": row["verification"],
                 "payload": json.dumps(row, ensure_ascii=False)}
                for row in snapshot()
            ])
        db.commit()

    with oracledb.connect(user="SAVOU_READER", password=reader_password, **options) as db:
        with db.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM admin.savou_catalogue WHERE status = 'verified'")
            print("Verified catalogue records readable by the service:", cursor.fetchone()[0])


if __name__ == "__main__":
    main()
