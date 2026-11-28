"""Create only test classifications and synthetic role fixtures in this new database."""
import asyncio
import os
from pathlib import Path
import sys
sys.path.insert(0, str(Path.cwd()))
from sqlalchemy import text
from src.core.database import AsyncSessionLocal, async_engine
from src.core.security import hash_password
from src.users.models import UserModel, UserRoleEnum
from tests.group_fixtures import seed_group_options
from ulid import ULID


async def main():
    async with AsyncSessionLocal.begin() as db:
        identity = (await db.execute(text("SELECT current_database(), current_user, inet_server_port(), rolsuper FROM pg_roles WHERE rolname=current_user"))).one()
        if tuple(identity) != ("nu_ben_eval_20261128_test", "nu_eval_app", 5459, False):
            raise RuntimeError("Unexpected test database")
        await seed_group_options(db)
        for role, name in [("user","open"),("user","full"),("user","filler"),("user","unrelated"),
                           ("user","race_a"),("user","race_b"),("user","cross"),("organizer","other_org"),("leader","leader")]:
            db.add(UserModel(id=str(ULID()),username="ben_"+name,role=UserRoleEnum(role),
                             password_hash=hash_password(os.environ["SEED_PASSWORD"])))
    await async_engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
