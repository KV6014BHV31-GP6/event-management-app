"""Assigned-event discovery contracts on isolated SQLite."""
import pytest
from tests.test_journey_attribution import seed_event, assignment
from tests.test_demo_readiness import auth
from src.journey.policy import state


@pytest.mark.asyncio
async def test_leader_events_only_active_own_assignments(client, db_session, monkeypatch):
    case = await seed_event(db_session, monkeypatch)
    leader = case['users']['one']
    result = await client.get('/api/v2/me/leader-events', headers=auth(leader))
    assert result.status_code == 200
    assert result.headers['cache-control'] == 'no-store'
    assert {row['public_id'] for row in result.json()['events']} == {case['event'].public_id, case['other_event'].public_id}
    assert all(row['workflow']['state'] == 'published' for row in result.json()['events'])
    row = await state(db_session, 'leader:' + case['other_event'].public_id + ':' + leader.id)
    row.data = {**row.data, 'active': False}
    await db_session.commit()
    result = await client.get('/api/v2/me/leader-events', headers=auth(leader))
    assert [row['public_id'] for row in result.json()['events']] == [case['event'].public_id]
    assert (await client.get('/api/v2/me/leader-events', headers=auth(case['users']['unassigned']))).json() == {'events': []}
    assert (await client.get('/api/v2/me/leader-events', headers=auth(case['users']['owner']))).status_code == 403
    assert (await client.get('/api/v2/me/leader-events')).status_code == 401
