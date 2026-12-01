import asyncio
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from src.core.database import Base, get_async_db
from src.main import app
from src.phase2 import assets
from src.phase2.models import AssetModel
from src.users.models import UserModel
from tests.test_demo_readiness import actors, auth


PATH = '/api/v2/files'
PNG = b'\x89PNG\r\n\x1a\nSYNTHETIC'


@pytest.fixture
def upload_dir(tmp_path, monkeypatch):
    path = tmp_path / 'private'
    monkeypatch.setattr(assets.settings, 'PRIVATE_UPLOAD_DIR', str(path))
    return path


async def post_file(client, actor, operation_id=None, *, content=PNG,
                    name='synthetic.png', purpose='supporting_document'):
    headers = auth(actor) if actor else {}
    if operation_id is not None:
        headers['X-Upload-Operation-Id'] = str(operation_id)
    return await client.post(PATH, headers=headers, data={'purpose': purpose},
                             files={'file': (name, content, 'image/png')})


async def test_upload_receipt_is_private_idempotent_and_payload_bound(
    client, db_session, actors, upload_dir,
):
    owner, other = actors['a'], actors['b']
    operation_id = uuid4()
    receipt_path = f'{PATH}/receipts/{operation_id}'

    assert (await client.get(receipt_path)).status_code == 401
    assert (await post_file(client, None, operation_id)).status_code == 401
    assert (await client.get(receipt_path, headers=auth(owner))).status_code == 404
    assert (await post_file(client, owner, UUID(int=0))).status_code == 422
    assert (await client.get(f'{PATH}/receipts/not-a-uuid', headers=auth(owner))).status_code == 422

    inserted = await post_file(client, owner, operation_id)
    assert inserted.status_code == 201
    file = inserted.json()
    receipt = await client.get(receipt_path, headers=auth(owner))
    assert receipt.status_code == 200
    assert receipt.headers['cache-control'] == 'no-store'
    assert receipt.json() == file
    assert (await client.get(receipt_path, headers=auth(other))).status_code == 404
    assert (await client.get(file['url'], headers=auth(other))).status_code == 403
    assert (await client.get(file['url'], headers=auth(owner))).content == PNG

    replay = await post_file(client, owner, str(operation_id).upper())
    assert replay.status_code == 201
    assert replay.json() == file
    for change in ({'content': PNG + b'CHANGED'}, {'name': 'changed.png'},
                   {'purpose': 'event_image'}):
        assert (await post_file(client, owner, operation_id, **change)).status_code == 409
    assert await db_session.scalar(select(func.count()).select_from(AssetModel)) == 1
    assert len(list(upload_dir.iterdir())) == 1

    separate_operations = [
        await post_file(client, other, operation_id),
        await post_file(client, owner),
        await post_file(client, owner),
    ]
    assert all(response.status_code == 201 for response in separate_operations)
    assert len({file['id'], *(response.json()['id'] for response in separate_operations)}) == 4


async def test_upload_receipt_survives_lost_commit_acknowledgement(
    client, db_session, actors, upload_dir, monkeypatch,
):
    owner = actors['a']
    operation_id = uuid4()
    commit = db_session.commit

    async def commit_without_acknowledgement():
        await commit()
        raise RuntimeError('synthetic lost acknowledgement')

    with monkeypatch.context() as patch:
        patch.setattr(db_session, 'commit', commit_without_acknowledgement)
        with pytest.raises(RuntimeError, match='synthetic lost acknowledgement'):
            await post_file(client, owner, operation_id)

    receipt = await client.get(f'{PATH}/receipts/{operation_id}', headers=auth(owner))
    assert receipt.status_code == 200
    assert (await client.get(receipt.json()['url'], headers=auth(owner))).content == PNG
    assert (await post_file(client, owner, operation_id)).json() == receipt.json()
    assert await db_session.scalar(select(func.count()).select_from(AssetModel)) == 1
    assert len(list(upload_dir.iterdir())) == 1


async def test_precommit_failure_leaves_no_file_or_receipt(
    client, db_session, actors, upload_dir, monkeypatch,
):
    owner = SimpleNamespace(username=actors['a'].username)
    operation_id = uuid4()
    flush = db_session.flush

    async def fail_upload_flush():
        if any(isinstance(row, AssetModel) for row in db_session.new):
            raise RuntimeError('synthetic precommit failure')
        await flush()

    with monkeypatch.context() as patch:
        patch.setattr(db_session, 'flush', fail_upload_flush)
        with pytest.raises(RuntimeError, match='synthetic precommit failure'):
            await post_file(client, owner, operation_id)

    receipt = await client.get(f'{PATH}/receipts/{operation_id}', headers=auth(owner))
    assert receipt.status_code == 404
    assert list(upload_dir.iterdir()) == []
    assert (await post_file(client, owner, operation_id)).status_code == 201
    assert await db_session.scalar(select(func.count()).select_from(AssetModel)) == 1


async def test_concurrent_upload_retries_share_one_file(
    client, actors, upload_dir, tmp_path, monkeypatch,
):
    owner = actors['a']
    engine = create_async_engine(f'sqlite+aiosqlite:///{tmp_path / "concurrent.db"}')
    session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)

    async def isolated_session():
        async with session_factory() as session:
            yield session

    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with session_factory() as session:
            session.add(UserModel(id=owner.id, username=owner.username, password_hash='synthetic'))
            await session.commit()

        monkeypatch.setitem(app.dependency_overrides, get_async_db, isolated_session)
        operation_id = uuid4()
        first, second = await asyncio.gather(
            post_file(client, owner, operation_id),
            post_file(client, owner, operation_id),
        )
        assert first.status_code == second.status_code == 201
        assert first.json() == second.json()
        async with session_factory() as session:
            assert await session.scalar(select(func.count()).select_from(AssetModel)) == 1
        assert len(list(upload_dir.iterdir())) == 1
    finally:
        await engine.dispose()
