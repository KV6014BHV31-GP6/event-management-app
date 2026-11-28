"""Add the offline document table to the existing synthetic staging schema."""
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine

from registration_groups_staging import TARGET

OPERATION = "nu-staging-offline-documents-20261129-v1"
TRIGGER = "NU_STAGING_OFFLINE_DOCUMENTS_OPERATION"
TABLE = "phase2_offline_documents"
LEDGER = "nu_offline_document_schema_migrations"


def target_url(env):
    operation = env.get(TRIGGER)
    if not operation:
        return None
    if operation != OPERATION:
        raise ValueError("UNKNOWN_STAGING_OFFLINE_DOCUMENTS_OPERATION")
    required = {
        **TARGET, "RAILWAY_ENVIRONMENT_NAME": "staging",
        "RAILWAY_SERVICE_NAME": "rose-pulse-web", "NU_DEMO_PROFILE": "synthetic",
        "NU_TRUSTED_HTTPS_ORIGIN": "https://rosepulse.up.railway.app",
        "NU_INIT_EMPTY_DB": "no", "ENVIRONMENT": "production",
    }
    if any(env.get(key) != value for key, value in required.items()):
        raise ValueError("REFUSE_WRONG_STAGING_TARGET")
    url = make_url(env.get("DATABASE_URL", ""))
    if (url.drivername not in {"postgresql", "postgresql+asyncpg"}
            or url.host != "postgres17.railway.internal" or url.port not in {None, 5432}
            or url.database != "nu_staging" or url.query or "#" in env["DATABASE_URL"]):
        raise ValueError("REFUSE_WRONG_DATABASE_ENDPOINT")
    return url.set(drivername="postgresql+asyncpg", port=5432)


def verify_schema(conn):
    # PG17 deparses these definitions independently of SQLAlchemy's create DDL.
    relation = "'public.phase2_offline_documents'::regclass"
    ordinary = conn.scalar(text(f"""
        SELECT relkind = 'r' AND relpersistence = 'p' AND NOT relispartition
               AND NOT relrowsecurity AND NOT EXISTS (
                   SELECT 1 FROM pg_inherits WHERE inhrelid = c.oid OR inhparent = c.oid)
               AND NOT EXISTS (
                   SELECT 1 FROM pg_trigger WHERE tgrelid = c.oid
                   AND (NOT tgisinternal OR tgenabled <> 'O'))
        FROM pg_class c WHERE c.oid = {relation}
    """))
    columns = conn.execute(text(f"""
        SELECT attname, format_type(atttypid, atttypmod),
               attnotnull AND NOT atthasdef AND attidentity = '' AND attgenerated = ''
               AND attcollation = typcollation
        FROM pg_attribute JOIN pg_type ON pg_type.oid = atttypid
        WHERE attrelid = {relation} AND attnum > 0 AND NOT attisdropped ORDER BY attnum
    """)).all()
    expected_columns = [
        ("operation_id", "character varying(36)", True),
        ("file_id", "character varying(26)", True),
        ("event_id", "bigint", True),
        ("submission_id", "character varying(36)", True),
        ("sha256", "character varying(64)", True),
        ("content", "bytea", True),
    ]
    constraints = conn.execute(text(f"""
        SELECT pg_get_constraintdef(oid), convalidated
        FROM pg_constraint WHERE conrelid = {relation}
    """)).all()
    expected_constraints = [
        ("PRIMARY KEY (operation_id)", True), ("UNIQUE (file_id)", True),
        ("FOREIGN KEY (file_id) REFERENCES phase2_files(id)", True),
        ("FOREIGN KEY (event_id) REFERENCES events(id)", True),
    ]
    indexes = conn.execute(text(f"""
        SELECT pg_get_indexdef(indexrelid), indisvalid AND indisready AND indislive
        FROM pg_index WHERE indrelid = {relation}
    """)).all()
    expected_indexes = [
        (f"CREATE UNIQUE INDEX {TABLE}_pkey ON public.{TABLE} USING btree (operation_id)", True),
        (f"CREATE UNIQUE INDEX {TABLE}_file_id_key ON public.{TABLE} USING btree (file_id)", True),
        (f"CREATE INDEX ix_{TABLE}_submission_id ON public.{TABLE} USING btree (submission_id)", True),
    ]
    if (ordinary is not True or columns != expected_columns
            or sorted(constraints) != sorted(expected_constraints)
            or sorted(indexes) != sorted(expected_indexes)):
        raise ValueError("OFFLINE_DOCUMENT_SCHEMA_MISMATCH")


def migrate(conn):
    from src.main import app  # noqa: F401, load the same model registry as the launcher
    from src.phase2.models import OfflineDocumentModel

    table = OfflineDocumentModel.__table__
    conn.execute(text("SET LOCAL lock_timeout = '5s'"))
    conn.execute(text("SET LOCAL statement_timeout = '90s'"))
    conn.execute(text("SET LOCAL search_path = public, pg_temp"))
    conn.execute(text("SELECT pg_advisory_xact_lock(hashtext(:key))"), {"key": OPERATION})
    identity = conn.execute(text("""
        SELECT current_database(), rolsuper
        FROM pg_roles WHERE rolname = current_user
    """)).one()
    if identity != ("nu_staging", False):
        raise ValueError("REFUSE_WRONG_OR_PRIVILEGED_DATABASE")
    existing = set(conn.execute(text(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
    )).scalars())
    if not (table.metadata.tables.keys() - {TABLE}).issubset(existing):
        raise ValueError("REFUSE_PARTIAL_SCHEMA")
    if TABLE in existing or LEDGER in existing:
        if not {TABLE, LEDGER}.issubset(existing):
            raise ValueError("OFFLINE_DOCUMENT_RECEIPT_MISMATCH")
        conn.execute(text(f"LOCK TABLE public.{TABLE} IN ACCESS SHARE MODE"))
        verify_schema(conn)
        if conn.execute(text(f"SELECT migration_id FROM public.{LEDGER}")).scalars().all() != [OPERATION]:
            raise ValueError("OFFLINE_DOCUMENT_RECEIPT_MISMATCH")
        return "VERIFIED_ALREADY_APPLIED"

    table.create(conn, checkfirst=False)
    verify_schema(conn)
    conn.execute(text(f"CREATE TABLE public.{LEDGER} (migration_id varchar(80) PRIMARY KEY)"))
    conn.execute(text(f"INSERT INTO public.{LEDGER} (migration_id) VALUES (:key)"), {"key": OPERATION})
    return "APPLIED"


async def apply_offline_documents(env):
    url = target_url(env)
    if url is None:
        return "SKIPPED_NO_EXPLICIT_OPERATION"
    engine = create_async_engine(url, hide_parameters=True)
    try:
        async with engine.begin() as conn:
            return await conn.run_sync(migrate)
    finally:
        await engine.dispose()
