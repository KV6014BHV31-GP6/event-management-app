"""Create the assisted document table on an explicitly acknowledged development database."""
import argparse
import asyncio
from sqlalchemy import text
from src.core.config import settings
from src.core.database import async_engine
from src.phase2.models import OfflineDocumentModel


async def migrate(expected_database):
    if settings.ENVIRONMENT != 'development' or async_engine.dialect.name != 'postgresql':
        raise ValueError('Development PostgreSQL required.')
    from src.main import app  # noqa: F401 (register the referenced tables)
    async with async_engine.begin() as conn:
        database, superuser = (await conn.execute(text(
            'SELECT current_database(), rolsuper FROM pg_roles WHERE rolname=current_user'))).one()
        if database != expected_database or superuser:
            raise ValueError('Expected database and non-superuser owner required.')
        await conn.execute(text("SET LOCAL lock_timeout='5s'"))
        await conn.execute(text("SELECT pg_advisory_xact_lock(hashtext('phase2_offline_documents'))"))
        await conn.run_sync(lambda sync: OfflineDocumentModel.__table__.create(sync, checkfirst=True))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True)
    args = parser.parse_args()
    async def run():
        try:
            await migrate(args.database)
        finally:
            await async_engine.dispose()
    asyncio.run(run())
