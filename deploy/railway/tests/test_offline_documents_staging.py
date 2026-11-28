"""Synthetic target checks and an opt-in rehearsal on this worktree's fresh PG17."""
import asyncio
import os
from pathlib import Path
import sys
from unittest.mock import MagicMock, patch

import pytest
from sqlalchemy import event, inspect, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.engine import URL
from sqlalchemy.ext.asyncio import create_async_engine

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "deploy/railway"))
sys.path.insert(0, str(ROOT / "backend"))
import offline_documents_staging as migration

SCOPED = {
    migration.TRIGGER: migration.OPERATION, **migration.TARGET,
    "RAILWAY_ENVIRONMENT_NAME": "staging", "RAILWAY_SERVICE_NAME": "rose-pulse-web",
    "NU_DEMO_PROFILE": "synthetic", "NU_INIT_EMPTY_DB": "no", "ENVIRONMENT": "production",
    "NU_TRUSTED_HTTPS_ORIGIN": "https://rosepulse.up.railway.app",
    "DATABASE_URL": "postgresql://synthetic@postgres17.railway.internal:5432/nu_staging",
}
TABLE, LEDGER = migration.TABLE, migration.LEDGER


def test_trigger_precedes_engine_creation():
    with patch.object(migration, "create_async_engine") as engine:
        for env in ({}, {migration.TRIGGER: ""}):
            assert asyncio.run(migration.apply_offline_documents(env)) == "SKIPPED_NO_EXPLICIT_OPERATION"
        with pytest.raises(ValueError, match="UNKNOWN_STAGING_OFFLINE_DOCUMENTS_OPERATION"):
            asyncio.run(migration.apply_offline_documents({migration.TRIGGER: "unknown"}))
        engine.assert_not_called()
    assert migration.target_url(SCOPED).drivername == "postgresql+asyncpg"


@pytest.mark.parametrize("key", [*migration.TARGET, "NU_INIT_EMPTY_DB", "ENVIRONMENT",
                                 "RAILWAY_ENVIRONMENT_NAME", "RAILWAY_SERVICE_NAME",
                                 "NU_TRUSTED_HTTPS_ORIGIN", "NU_DEMO_PROFILE"])
def test_missing_or_foreign_target(key):
    env = SCOPED.copy()
    del env[key]
    for invalid in (env, {**env, key: "wrong"}):
        with pytest.raises(ValueError, match="REFUSE_WRONG_STAGING_TARGET"):
            migration.target_url(invalid)


@pytest.mark.parametrize("endpoint", [
    "postgresql://elsewhere/nu_staging", "postgresql://postgres17.railway.internal:5541/nu_staging",
    "postgresql://postgres17.railway.internal/other", "postgresql://postgres17.railway.internal/nu_staging?host=elsewhere",
    "postgresql://postgres17.railway.internal/nu_staging#suffix", "mysql://postgres17.railway.internal/nu_staging",
])
def test_wrong_endpoint(endpoint):
    with pytest.raises(ValueError, match="REFUSE_WRONG_DATABASE_ENDPOINT"):
        migration.target_url({**SCOPED, "DATABASE_URL": endpoint})


@pytest.fixture
def product(monkeypatch):
    # The product import constructs a lazy engine. Unit cases never connect to it.
    monkeypatch.setenv("DATABASE_URL", "postgresql+asyncpg://synthetic@127.0.0.1:5541/nu_staging")
    monkeypatch.setenv("JWT_SECRET_KEY", "local-unit-fixture-" + "x" * 32)
    monkeypatch.setenv("ENVIRONMENT", "production")
    from src.main import app  # noqa: F401
    from src.phase2.models import OfflineDocumentModel
    return OfflineDocumentModel.__table__


@pytest.mark.parametrize("identity", [
    ("other", False), ("nu_staging", True),
])
def test_wrong_database_or_privileged_role_stops_before_ddl(product, identity):
    conn = MagicMock()
    conn.execute.return_value.one.return_value = identity
    with patch.object(product, "create") as create:
        with pytest.raises(ValueError, match="REFUSE_WRONG_OR_PRIVILEGED_DATABASE"):
            migration.migrate(conn)
        create.assert_not_called()


@pytest.mark.parametrize("unexpected", ["missing_parent", "table_without_receipt", "receipt_without_table"])
def test_partial_or_unreceipted_schema_stops_before_ddl(product, unexpected):
    existing = set(product.metadata.tables) - {TABLE}
    if unexpected == "missing_parent":
        existing.remove("phase2_files")
    elif unexpected == "table_without_receipt":
        existing.add(TABLE)
    else:
        existing.add(LEDGER)
    conn = MagicMock()
    conn.execute.return_value.one.return_value = ("nu_staging", False)
    conn.execute.return_value.scalars.return_value = existing
    with patch.object(product, "create") as create:
        with pytest.raises(ValueError, match="REFUSE_PARTIAL_SCHEMA|OFFLINE_DOCUMENT_RECEIPT_MISMATCH"):
            migration.migrate(conn)
        create.assert_not_called()


def test_catalog_verifier_matches_model_and_rejects_drift(product):
    # Exercise comparison against catalog-shaped rows independently built from
    # the frozen model. The native test below also exercises the catalog queries.
    columns = []
    for c in product.columns:
        typ = c.type.compile(dialect=postgresql.dialect()).lower().replace("varchar", "character varying")
        columns.append((c.name, typ, not c.nullable))
    constraints = [(f"PRIMARY KEY ({product.primary_key.columns.keys()[0]})", True)]
    for fk in product.foreign_keys:
        constraints.append((f"FOREIGN KEY ({fk.parent.name}) REFERENCES {fk.column.table.name}({fk.column.name})", True))
    unique = next(c.name for c in product.columns if c.unique)
    constraints.append((f"UNIQUE ({unique})", True))
    index = next(iter(product.indexes))
    indexes = [
        (f"CREATE UNIQUE INDEX {TABLE}_pkey ON public.{TABLE} USING btree (operation_id)", True),
        (f"CREATE UNIQUE INDEX {TABLE}_{unique}_key ON public.{TABLE} USING btree ({unique})", True),
        (f"CREATE INDEX {index.name} ON public.{TABLE} USING btree ({index.columns.keys()[0]})", True),
    ]

    def verify(col_rows, con_rows, idx_rows):
        conn = MagicMock()
        conn.scalar.return_value = True
        conn.execute.side_effect = [MagicMock(**{"all.return_value": rows})
                                    for rows in (col_rows, con_rows, idx_rows)]
        migration.verify_schema(conn)

    verify(columns, constraints, indexes)
    for changed in [
        (columns[:-1], constraints, indexes),
        ([("operation_id", "character varying(35)", True), *columns[1:]], constraints, indexes),
        ([("operation_id", "character varying(36)", False), *columns[1:]], constraints, indexes),
        (columns, constraints[:-1], indexes), (columns, constraints[1:], indexes),
        (columns, constraints + [("CHECK (true)", True)], indexes),
        (columns, constraints, indexes[:-1]), (columns, constraints, [*indexes, indexes[0]]),
    ]:
        with pytest.raises(ValueError, match="OFFLINE_DOCUMENT_SCHEMA_MISMATCH"):
            verify(*changed)


@pytest.mark.skipif(os.getenv("NU_OFFLINE_DOCUMENTS_TEST_PG") != "yes", reason="requires dedicated worktree PG17")
def test_postgres_first_repeat_rollback_corruption_and_existing_rows(product):
    # Use a fresh bootstrap-owned nu_staging with a non-superuser application role.
    # Bind to this cluster via its actual postmaster PID file and server start time.
    data = ROOT / ".nu-ben-evidence/railway-migration-bootstrap2/pgdata"
    pid = (data / "postmaster.pid").read_text().splitlines()
    assert Path(pid[1]).resolve() == data.resolve()
    port = int(pid[3])
    assert 1024 <= port <= 65535 and port != 5459
    url = URL.create("postgresql+asyncpg", username="nu_offline_test", host="127.0.0.1",
                     port=port, database="nu_staging", password=os.getenv("NU_OFFLINE_DOCUMENTS_TEST_PASSWORD"))

    async def rehearse():
        engine = create_async_engine(url, hide_parameters=True)
        baseline = [t for t in product.metadata.sorted_tables if t.name != TABLE]

        async def existing_rows(conn):
            return {t.name: (await conn.execute(t.select().order_by(*t.primary_key.columns))).all()
                    for t in baseline}

        try:
            async with engine.begin() as conn:
                start, server_port, major = (await conn.execute(text(
                    "SELECT floor(extract(epoch from pg_postmaster_start_time())), inet_server_port(), "
                    "current_setting('server_version_num')::int / 10000"
                ))).one()
                assert abs(start - int(pid[2])) <= 1 and server_port == port and major == 17
                identity = (await conn.execute(text(
                    "SELECT owner.rolsuper, actor.rolsuper FROM pg_database d "
                    "JOIN pg_roles owner ON owner.oid = d.datdba "
                    "JOIN pg_roles actor ON actor.rolname = current_user "
                    "WHERE d.datname = current_database()"
                ))).one()
                assert identity == (True, False), "Rehearse existing bootstrap-owned Railway database"
                assert await conn.run_sync(lambda sync: inspect(sync).get_table_names(schema="public")) == []
                await conn.run_sync(lambda sync: product.metadata.create_all(sync, tables=baseline))
                users = product.metadata.tables["users"]
                await conn.execute(users.insert().values(id="fixture", username="offline-test", password_hash="fixture"))
                await conn.execute(product.metadata.tables["phase2_files"].insert().values(
                    id="fixture-file", owner_id="fixture", purpose="supporting_document", name="fixture.txt",
                    mime_type="text/plain", size=1, storage_key="fixture"))
                before = await existing_rows(conn)

            def fail_after_receipt(_conn, _cursor, statement, *_):
                if statement.startswith(f"INSERT INTO public.{LEDGER} "):
                    raise RuntimeError("INJECTED_AFTER_RECEIPT")

            async def apply():
                with patch.object(migration, "create_async_engine", return_value=engine):
                    return await migration.apply_offline_documents(SCOPED)

            event.listen(engine.sync_engine, "after_cursor_execute", fail_after_receipt)
            try:
                with pytest.raises(RuntimeError, match="INJECTED_AFTER_RECEIPT"):
                    await apply()
            finally:
                event.remove(engine.sync_engine, "after_cursor_execute", fail_after_receipt)
            async with engine.connect() as conn:
                tables = await conn.run_sync(lambda sync: inspect(sync).get_table_names(schema="public"))
                assert {TABLE, LEDGER}.isdisjoint(tables)
                assert await existing_rows(conn) == before

            assert await apply() == "APPLIED"
            assert await apply() == "VERIFIED_ALREADY_APPLIED"
            async with engine.connect() as conn:
                assert await existing_rows(conn) == before
                assert (await conn.execute(text(f"SELECT migration_id FROM public.{LEDGER}"))).scalars().all() == [migration.OPERATION]
                assert await conn.scalar(text(f"SELECT count(*) FROM public.{TABLE}")) == 0
                corruptions = (
                    f"ALTER TABLE {TABLE} ALTER COLUMN sha256 TYPE varchar(65)",
                    f"ALTER TABLE {TABLE} ALTER COLUMN content DROP NOT NULL",
                    f"ALTER TABLE {TABLE} DROP CONSTRAINT {TABLE}_event_id_fkey",
                    f"ALTER TABLE {TABLE} DROP CONSTRAINT {TABLE}_file_id_key",
                    f"ALTER TABLE {TABLE} DROP CONSTRAINT {TABLE}_pkey",
                    f"DROP INDEX ix_{TABLE}_submission_id",
                )
                for statement in corruptions:
                    savepoint = await conn.begin_nested()
                    await conn.execute(text(statement))
                    with pytest.raises(ValueError, match="OFFLINE_DOCUMENT_SCHEMA_MISMATCH"):
                        await conn.run_sync(migration.migrate)
                    await savepoint.rollback()
        finally:
            await engine.dispose()

    asyncio.run(rehearse())
