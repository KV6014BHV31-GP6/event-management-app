"""Public quotas distinguish confirmed places from active invitation holds."""
from datetime import timedelta

from sqlalchemy import select

from src.journey import policy
from src.journey.models import JourneyState
from tests.test_adaptive_waitlist import setup, queue, release


async def test_public_detail_and_catalog_include_invitation_holds(client, setup):
    event, other, actors = setup
    ids = await queue(client, actors, event)
    await release(client, actors, ids)

    detail = await client.get('/api/v1/events/' + event.public_id)
    assert detail.status_code == 200
    quota = detail.json()['quota']
    assert quota['online'] == {'approved': 0, 'capacity': 1, 'offer_holds': 1, 'available': 0}
    assert quota['offline']['offer_holds'] == 0
    assert quota['waitingCount'] == 2
    assert quota['total']['offer_holds'] == 1

    catalog = await client.get('/api/v1/events?page=1&pageSize=100')
    assert catalog.status_code == 200
    rows = {row['public_id']: row for row in catalog.json()['data']}
    assert rows[event.public_id]['quota'] == quota
    assert rows[other.public_id]['quota']['online']['offer_holds'] == 0


async def test_expired_invitation_does_not_occupy_public_quota(client, setup, db_session):
    event, _, actors = setup
    ids = await queue(client, actors, event)
    await release(client, actors, ids)
    offer = await db_session.scalar(select(JourneyState).where(
        JourneyState.kind == 'offer', JourneyState.event_id == event.id))
    offer.data = {**offer.data, 'expires_at': policy.iso(policy.now() - timedelta(seconds=1))}
    await db_session.commit()

    detail = await client.get('/api/v1/events/' + event.public_id)
    assert detail.status_code == 200
    assert detail.json()['quota']['online'] == {
        'approved': 0, 'capacity': 1, 'offer_holds': 0, 'available': 1}
