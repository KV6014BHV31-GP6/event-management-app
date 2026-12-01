"""Start or exercise a fresh, synthetic-only ROSE Pulse take workspace."""

import argparse
import asyncio
from base64 import b64decode
from datetime import timedelta
from getpass import getpass
import json
import os
from pathlib import Path
from secrets import token_urlsafe
import socket
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


OPS = "/api/v2/operations"
ACTORS = {"organizer": "retake_organizer", "leader": "retake_leader", "user": "retake_participant"}
TAKES = (
    ("A", "Community Garden Volunteer Orientation", "Showcase",
     ("Amina", "Cedar"), ("Lina", "Maple"), ("Maya", "Willow")),
    ("B", "Neighbourhood Repair Workshop", "Rehearsal",
     ("Noor", "Rowan"), ("Sara", "Birch"), ("Hana", "Aspen")),
)
PNG = b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAACAAAAASCAIAAAC1qksFAAAAIElEQVR4nGNwqIiiKWIYtWDUglELRi0YtWDUAgc6WAAAo/xon8ZT/wUAAAAASUVORK5CYII="
)


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def form(take, lane, names):
    return {
        "first_name": names[0],
        "last_name": names[1],
        "gender": "female",
        "age_group_code": "18_29",
        "phone": f"0000000{ord(take)}{lane}",
        "national_id": f"SYNTHETIC-RETAKE-{take}-{lane}",
    }


class Journey:
    def __init__(self, client):
        self.client = client
        self.headers = {}

    async def request(self, method, path, role=None, status=200, **kwargs):
        headers = {**self.headers.get(role, {}), **kwargs.pop("headers", {})}
        response = await self.client.request(method, path, headers=headers, **kwargs)
        require(response.status_code == status, f"{method} {path}: expected {status}, got {response.status_code}")
        return response.json()

    async def command(self, path, data, role=None, version=None, status=200, **kwargs):
        payload = {"contract_version": "rose.demo-journey.v1", "operation_id": str(uuid4()), "data": data}
        if version is not None:
            payload["expected_version"] = version
        return await self.request("POST", OPS + path, role, status, json=payload, **kwargs)

    async def event_command(self, event, action, data, role="organizer", status=200):
        path = f"/events/{event}"
        current = await self.request("GET", OPS + path, role)
        return await self.command(f"{path}/{action}", data, role, current["workflow"]["version"], status)

    async def apply(self, event, person, role=None, status=200):
        headers = {} if role else {"X-Application-Key": token_urlsafe(32)}
        return await self.command(f"/events/{event}/applications",
                                  {"application": person, "source": {"kind": "direct"}}, role, status=status,
                                  headers=headers)

    async def registration(self, registration, role="organizer"):
        return await self.request("GET", f"{OPS}/registrations/{registration}", role)

    async def approve(self, registration):
        current = await self.registration(registration)
        require(current["booking_state"] == "pending", "Expected pending review")
        await self.command(f"/registrations/{registration}/review",
                           {"decision": "approve", "reason": "Synthetic take approval"},
                           "organizer", current["version"])
        require((await self.registration(registration))["booking_state"] == "confirmed", "Expected approved place")


async def provision(journey, leader, image, spec):
    from src.journey.policy import iso, now

    take, title, group, booking_names, guest_names, offline_names = spec
    clock = now()
    event_end = clock + timedelta(days=3)
    registration_close = event_end - timedelta(hours=1)
    checkin_close = event_end + timedelta(hours=1)
    event = await journey.command("/events", {
        "event": {"title": title, "overview": f"Synthetic {group.lower()} scenario for take {take}. "
                 "All participants and arrangements are fictional.",
                 "location": "Fictional Community Centre", "start_time": iso(clock - timedelta(minutes=5)),
                 "end_time": iso(event_end), "online_quota": 4, "offline_quota": 3,
                 "image_file_ids": [image]},
        "timezone": "Asia/Kuala_Lumpur",
        "registration_opens_at": iso(clock - timedelta(hours=1)),
        "registration_closes_at": iso(registration_close),
        "policy": {"allocation_mode": "separate_pools_offer", "offer_minutes": 30, "walkin_pool": "offline",
                   "checkin_opens_at": iso(clock - timedelta(minutes=15)),
                   "checkin_closes_at": iso(checkin_close), "reminder_hours": 24,
                   "low_demand_ratio": 0.5},
    }, "organizer")
    public = event["resource_id"]
    await journey.event_command(public, "publish", {})
    await journey.event_command(public, "leaders", {"leader_id": leader, "reserved_quota": 1, "active": True})
    listing = await journey.request("GET", f"/api/v1/events/{public}")
    require(listing["title"] == title and listing["workflow"]["state"] == "published", "Public readback mismatch")
    batch = {
        "contract_version": "rose.offline-sync.v2", "batch_id": str(uuid4()),
        "items": [{"client_submission_id": str(uuid4()), "application": form(take, 3, offline_names)}],
    }
    return {
        "label": take, "collection": group, "title": title, "event_public_id": public,
        "checkin_closes_at": iso(checkin_close),
        "registration_closes_at": iso(registration_close),
        "cancel_case": form(take, 1, booking_names), "cross_event_guest_case": form(take, 2, guest_names),
        "offline_case": {"label": f"Take {take} offline", "retention_days": 7, "batch": batch},
    }


async def exercise_take(journey, take):
    event = take["event_public_id"]
    guest = await journey.apply(event, take["cross_event_guest_case"])
    cancel = (await journey.apply(event, take["cancel_case"]))["resource_id"]
    await journey.approve(cancel)
    detail = await journey.registration(cancel)
    await journey.command(f"/registrations/{cancel}/cancel", {"reason": "Synthetic cancellation"},
                          "organizer", detail["version"])
    duplicate = await journey.apply(event, take["cancel_case"], status=409)
    require(duplicate["detail"]["code"] == "IMMUTABLE_CONFLICT", "Cancellation duplicate guard mismatch")

    batch = take["offline_case"]["batch"]
    path = f"/api/v2/events/{event}/offline-batches"
    receipt = await journey.request("POST", path, "leader", json=batch)
    accepted = receipt["items"][0]
    require(accepted["outcome"] == "accepted", "Offline submission was not accepted")
    replay = await journey.request("GET", f"{path}/{batch['batch_id']}", "leader")
    require(replay == receipt, "Offline receipt readback mismatch")
    registration = accepted["registration_id"]
    await journey.approve(registration)
    attendance = {"device_id": f"synthetic-take-{take['label']}", "attendance_operation_id": str(uuid4()),
                  "registration_id": registration}
    await journey.event_command(event, "attendance/intents", attendance, "leader")
    await journey.event_command(event, "attendance", attendance, "leader")
    arrival = await journey.request("GET", f"{OPS}/events/{event}/attendance/{attendance['attendance_operation_id']}",
                                    "leader")
    require(arrival["state"] == "arrived", "Attendance receipt readback mismatch")
    duplicate = await journey.event_command(event, "attendance/intents",
                                            {**attendance, "attendance_operation_id": str(uuid4())}, "leader", 409)
    require(duplicate["detail"]["code"] == "ALREADY_ARRIVED", "Attendance duplicate guard mismatch")
    return {"cancelled_registration": cancel, "guest_registration": guest["resource_id"],
            "arrival": arrival, "offline_receipt": receipt}


async def main(directory, listener):
    # All configuration is scoped to this process; the app's global engine never sees an existing URL.
    os.environ.update(
        DATABASE_URL=f"sqlite+aiosqlite:///{(directory / 'takes.db').as_posix()}",
        JWT_SECRET_KEY=token_urlsafe(48), ENVIRONMENT="development", STORAGE_PROVIDER="local",
        PRIVATE_UPLOAD_DIR=str(directory / "private"), UPLOAD_DIR=str(directory / "uploads"),
        API_V1_STR="/api/v1", NU_DEMO_PROFILE="synthetic", NU_DEMO_NAMESPACE="retake_",
        NU_DEMO_OWNER_IDS="", NU_DEMO_OUTBOX_FAIL_KINDS="",
        NU_NOTIFICATION_SCHEDULER="off",
    )
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
    from httpx import ASGITransport, AsyncClient
    from src.main import app
    from src.core.database import AsyncSessionLocal, Base, async_engine
    from src.core.security import hash_password
    from src.users.models import UserModel, UserRoleEnum
    from tests.group_fixtures import seed_group_options
    from ulid import ULID

    password = getpass("Set a fictional workspace password (8 to 72 bytes): ") if listener else token_urlsafe(24)
    require(8 <= len(password.encode()) <= 72, "Expected a password of 8 to 72 bytes")
    try:
        async with async_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        async with AsyncSessionLocal.begin() as db:
            await seed_group_options(db)
            users = {role: UserModel(id=str(ULID()), username=name, role=UserRoleEnum(role),
                                     password_hash=hash_password(password)) for role, name in ACTORS.items()}
            db.add_all(users.values())
            os.environ["NU_DEMO_OWNER_IDS"] = users["organizer"].id
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://fixture.local") as client:
            journey = Journey(client)
            for role, username in ACTORS.items():
                login = await journey.request("POST", "/api/v1/auth/login", json={"username": username, "password": password})
                journey.headers[role] = {"Authorization": "Bearer " + login["access_token"]}
            image = await journey.request("POST", "/api/v2/files", "organizer", 201,
                                          files={"file": ("synthetic.png", PNG, "image/png")},
                                          data={"purpose": "event_image"})
            takes = [await provision(journey, users["leader"].id, image["id"], spec) for spec in TAKES]
            account_form = form("A", 4, ("Rina", "Juniper"))
            manifest = {"fixture": "nu-demo-retake", "mode": "fresh" if listener else "verified",
                        "database": "temporary sqlite", "actors": ACTORS, "takes": takes,
                        "signed_in_crossover_case": account_form}
            if not listener:
                original = await exercise_take(journey, takes[0])
                before = await journey.registration(original["cancelled_registration"])
                require(before["booking_state"] == "cancelled", "Original cancellation missing")
                cross = await journey.apply(takes[1]["event_public_id"], takes[0]["cross_event_guest_case"], status=409)
                require(cross["detail"]["code"] == "IMMUTABLE_CONFLICT", "Cross-event guest guard mismatch")
                # A signed-in identity can use its own participant on both events.
                linked = [
                    await journey.registration((await journey.apply(take["event_public_id"], account_form, "user"))["resource_id"],
                                               "user") for take in takes
                ]
                require(linked[0]["registration"]["participant_id"] == linked[1]["registration"]["participant_id"],
                        "Signed-in crossover did not reuse the owned identity")
                retake = await exercise_take(journey, takes[1])
                require(original["arrival"]["registration_id"] != retake["arrival"]["registration_id"],
                        "Retake must use an independent registration")
                require(await journey.registration(original["cancelled_registration"]) == before,
                        "Retake changed the original cancelled booking")
                after = await journey.request("GET", f"{OPS}/events/{takes[0]['event_public_id']}/attendance/"
                                              f"{original['arrival']['operation_id']}", "leader")
                require(after == original["arrival"], "Retake changed the original arrival")
                manifest["verified"] = [
                    "distinct published events and people", "guest cross-event conflict and signed-in reuse",
                    "approval, cancellation, duplicate rejection for both takes",
                    "offline sync, receipt readback, approval and two-step attendance for both takes",
                    "original cancellation and arrival unchanged after retake",
                ]
            else:
                manifest["base_url"] = f"http://127.0.0.1:{listener.getsockname()[1]}"
            print(json.dumps(manifest, indent=2), flush=True)
        if listener:
            import uvicorn
            server = uvicorn.Server(uvicorn.Config(app, lifespan="off", access_log=False))
            await server.serve(sockets=[listener])
    finally:
        await async_engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--isolated-synthetic", action="store_true", required=True)
    parser.add_argument("--serve", action="store_true", help="Serve fresh takes on a system-selected loopback port")
    args = parser.parse_args()
    try:
        ZoneInfo("Asia/Kuala_Lumpur")
    except ZoneInfoNotFoundError:
        parser.error("Asia/Kuala_Lumpur time zone data is required. See docs/dev/NU_DEMO_RETAKE_FIXTURE.md.")
    with TemporaryDirectory(prefix="nu-demo-retake-") as target:
        if args.serve:
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", 0))
                asyncio.run(main(Path(target), listener))
        else:
            asyncio.run(main(Path(target), None))
