"""B13 on the frozen local run. Pass the JSON just produced by verify_runtime.py.

Run once per evidence directory: python -B concurrent_intake.py <runtime-proof.json>
The temporary row lock is scoped to the newly published event and is rolled back.
"""
import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
from threading import Barrier
from time import monotonic, monotonic_ns

import asyncpg
import requests

from acceptance_cases import batch, envelope
from evaluate import Evaluation, OPS, require, uid
from runtime import DB, FRONT, HOST, ROLE, ROOT, now, save


PRODUCT = "202ad3bc2a47e81dc7c5170984e4b207ab910708"
RUN = "20261128T132609Z-390460"
CONTROLLER = ROOT.parent / "integration"
REDACT = {"national_id", "phone", "actor_id", "created_by_user_id", "entry_operator_id"}

# Select only active event-row lock requests blocked directly by our holder or
# behind the first waiter. Parameterized application SQL contains no form data.
WAITERS = """
    WITH waiters AS MATERIALIZED (
      SELECT pid, pg_blocking_pids(pid) AS blockers, query_start::text, query,
             wait_event, clock_timestamp()::text AS sampled_at
      FROM pg_stat_activity
      WHERE datname=current_database() AND usename=current_user AND state='active'
        AND wait_event_type='Lock' AND query ILIKE '%FROM events%FOR UPDATE%'
    )
    SELECT * FROM waiters
    WHERE $1::int=ANY(blockers) OR blockers && ARRAY(
      SELECT pid FROM waiters WHERE $1::int=ANY(blockers))
    ORDER BY pid
"""
QUERIES = {
    "event": """SELECT e.public_id,e.title,e.online_quota,e.offline_quota,
        (SELECT count(*) FROM journey_state WHERE event_id=e.id AND kind='leader') assignments,
        (SELECT count(*) FROM journey_state WHERE event_id=e.id AND kind='offer') offers
        FROM events e WHERE e.public_id=$1""",
    "registrations": """SELECT r.id,r.participant_id,r.channel::text,r.status::text,
        j.data->>'review' AS review,p.national_id=$2 AND r.national_id=$2 AS identity_matches,
        r.reviewed_by_user_id=e.organizer_id AS reviewed_by_owner,r.created_at::text,
        r.reviewed_at::text FROM events e JOIN registrations r ON e.id=r.event_id
        JOIN participants p ON p.id=r.participant_id
        LEFT JOIN journey_state j ON j.key='registration:'||r.id
        WHERE e.public_id=$1 ORDER BY r.id""",
    "operations": """SELECT operation_id,receipt->>'kind' AS kind,receipt->>'resource_id' AS registration
        FROM journey_operations j JOIN events e ON e.id=j.event_id WHERE e.public_id=$1
        AND receipt->>'kind' IN ('application_create','registration_review') ORDER BY operation_id""",
    "items": """SELECT client_submission_id,receipt->>'outcome' AS outcome,receipt->>'code' AS code,
        receipt->>'registration_id' AS registration FROM phase2_sync_submissions s
        JOIN events e ON e.id=s.event_id WHERE e.public_id=$1""",
    "batches": """SELECT batch_id FROM phase2_sync_batches b JOIN events e ON e.id=b.event_id
        WHERE e.public_id=$1""",
}


def redacted(data):
    if isinstance(data, list):
        return [redacted(item) for item in data]
    if isinstance(data, dict):
        return {key: ("sha256:" + sha256(str(value).encode()).hexdigest()
                      if key in REDACT and value is not None else redacted(value))
                for key, value in data.items()}
    return data


def snapshot(e, stage, event, form):
    state = {"utc": now(), "quota": e.counts(event)}
    for name, query in QUERIES.items():
        params = (event, form["national_id"]) if name == "registrations" else (event,)
        state[name] = e.sql(query, *params)
    save(e.root / (stage + ".json"), state)
    return state


def send(e, name, actor, path, body, barrier=None):
    trace = dict(method="POST", path=path, role=actor, payload=redacted(body), worker_launch=now())
    with requests.Session() as session:
        session.trust_env = False
        request = requests.Request("POST", FRONT + path, json=body,
                                   headers={"Authorization": "Bearer " + e.auth[actor]})
        prepared = session.prepare_request(request)
        if barrier:
            trace["barrier_arrival"] = now()
            barrier.wait(timeout=5)
        trace.update(start=now(), start_ns=monotonic_ns())
        try:
            response = session.send(prepared, allow_redirects=False, timeout=12)
            trace.update(end_ns=monotonic_ns(), end=now(), status=response.status_code)
            trace["response"] = redacted(response.json())
        except (requests.RequestException, ValueError) as exc:
            trace.update(end_ns=monotonic_ns(), end=now(), transport_or_decode_error=type(exc).__name__)
    save(e.root / (name + ".json"), trace)
    return trace


async def dispatch(e, event, calls):
    gate = await asyncpg.connect(host=HOST, port=5459, user=ROLE, database=DB, password=e.secret["app"])
    proof = {"holder": gate.get_server_pid(), "event": event, "waiters": [], "waiter_query": WAITERS}
    def release_clients():
        proof.update(barrier_release=now(), barrier_release_ns=monotonic_ns())
    barrier = Barrier(2, action=release_clients)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            transaction = gate.transaction()
            await transaction.start()
            try:
                # Only a row on this attempt's event can become a blocking root.
                row = await gate.fetchval("SELECT id FROM events WHERE public_id=$1 AND title=$2 FOR UPDATE",
                                          event, "Evaluation concurrent-intake " + e.root.name[-8:], timeout=2)
                require(row is not None, "Fixture row lock scope mismatch")
                proof.update(lock_acquired=now(), launch=now())
                futures = [pool.submit(send, e, *call, barrier) for call in calls]
                deadline = monotonic() + 4
                while monotonic() < deadline:
                    await gate.execute("SELECT pg_stat_clear_snapshot()")
                    waiters = [dict(r) for r in await gate.fetch(WAITERS, proof["holder"], timeout=1)]
                    if len(waiters) > len(proof["waiters"]):
                        proof["waiters"] = waiters
                    if len(waiters) >= 2 or all(f.done() for f in futures):
                        break
                    await asyncio.sleep(.01)
            finally:
                proof["releasing_lock"] = now()
                await transaction.rollback()
                proof["released_lock"] = now()
                save(e.root / "overlap.json", proof)
            return [f.result() for f in futures], proof
    finally:
        await gate.close()


def read_receipt(e, name, path, actor):
    response = e.req("GET", path, actor, expected=None)
    receipt = dict(path=path, role=actor, utc=now(), status=response.status_code, response=redacted(response.json()))
    save(e.root / (name + ".json"), receipt)
    return receipt


def exercise(e, out):
    tag = e.root.name
    # Ordinary signup allows 20 characters. The canonical person key uses the full attempt tag.
    username = "concurrent-intake" + tag[-3:]
    require(not e.sql("SELECT 1 FROM users WHERE username=$1", username), "Signup fixture collision")
    e.req("POST", "/api/v1/users", expected=201, json=dict(username=username, password=e.secret["seed"]))
    token = e.req("POST", "/api/v1/auth/login", json=dict(username=username, password=e.secret["seed"]))
    e.auth["participant"] = token.json()["access_token"]
    event = e.event("concurrent-intake", places=2)
    owner = e.req("GET", "/api/v1/users/me", "owner").json()
    participant = e.req("GET", "/api/v1/users/me", "participant").json()
    require(owner["role"] == "organizer" and participant["role"] == "user"
            and participant["username"] == username and participant["id"] != owner["id"], "Actor mismatch")
    form = e.form(username) | {"national_id": tag}
    require(not e.sql("SELECT 1 FROM participants WHERE national_id=$1", tag), "Canonical identity collision")
    online = envelope(dict(application=form, source=dict(kind="direct", referral_code=None)))
    assisted = batch(form)
    op, item, bid = online["operation_id"], assisted["items"][0]["client_submission_id"], assisted["batch_id"]
    require(len({op, item, bid}) == 3, "Operation ID collision")
    offline_path = "/api/v2/events/" + event
    calls = [("online", "participant", OPS + "/events/" + event + "/applications", online),
             ("assisted", "owner", offline_path + "/offline-batches", assisted)]
    save(e.root / "intent.json", dict(utc=now(), event=event, online=op, assisted=item, batch=bid,
         routes=[dict(path=p, role=a, server_role={"owner": "organizer", "participant": "user"}[a],
                      payload=redacted(b)) for _, a, p, b in calls], sql=QUERIES))
    before = snapshot(e, "before", event, form)
    require(not before["registrations"] and not before["event"][0]["assignments"] and not before["event"][0]["offers"]
            and all(before["quota"][p]["available"] >= 2 for p in ("online", "offline")), "Seat precondition")
    (on, off), proof = asyncio.run(dispatch(e, event, calls))
    online_get = read_receipt(e, "online-receipt", OPS + "/receipts/" + op, "participant")
    batch_get = read_receipt(e, "batch-receipt", offline_path + "/offline-batches/" + bid, "owner")
    item_get = read_receipt(e, "item-receipt", offline_path + "/offline-submissions/" + item, "owner")
    pending = snapshot(e, "after-intake", event, form)

    decisions = []
    for row in pending["registrations"]:
        rid = row["id"]
        require(row["identity_matches"], "Unexpected person in fresh event")
        view = e.view(rid)
        save(e.root / ("initial-view-" + rid + ".json"), redacted(view))
        if view["booking_state"] == "pending":
            require("approve" in view["allowed_actions"], "Event owner cannot approve")
            body = envelope(dict(decision="approve", reason="Eligible synthetic case"))
            body["expected_version"] = view["version"]
            key = body["operation_id"]
            save(e.root / ("review-intent-" + rid + ".json"), body)
            reply = send(e, "review-" + rid, "owner", OPS + "/registrations/" + rid + "/review", body)
            receipt = read_receipt(e, "review-receipt-" + rid, OPS + "/receipts/" + key, "owner")
            decisions.append(dict(id=rid, operation_id=key, post=reply.get("status"), get=receipt))
    after = snapshot(e, "after", event, form)
    debit = {p: before["quota"][p]["available"] - after["quota"][p]["available"] for p in before["quota"]}
    approved = [r for r in after["registrations"] if r["status"] == "approved"]
    summary = dict(product_sha=PRODUCT, run=RUN, evidence=str(e.root.relative_to(out)), event=event,
                   operation_ids=dict(online=op, assisted=item, batch=bid), quota_debit=debit,
                   sql_approved=[r["id"] for r in approved], decision_operations=[d["operation_id"] for d in decisions],
                   overlap_ms=(min(on["end_ns"], off["end_ns"])-max(on["start_ns"], off["start_ns"]))/1e6,
                   observed_db_waiters=len(proof["waiters"]), code_sha256=sha256(Path(__file__).read_bytes()).hexdigest())
    breached = len(approved) > 1 or sum(debit.values()) > 1 or sum(q["approved"] for q in after["quota"].values()) > 1
    if breached:
        save(out / "ROOT-CHECKPOINT.json", dict(status="PRODUCT_INVARIANT_FAILED", utc=now(), **summary))
    save(e.root / "finding.json", summary)
    views = {r["id"]: redacted(e.view(r["id"])) for r in after["registrations"]}
    save(e.root / "final-views.json", views)
    require(not breached, "Product exceeded one confirmation or one debit")
    require(len(approved) == len(after["registrations"]) == len(decisions) == 1, "Expected one reviewed booking")
    row = approved[0]
    rid, route = row["id"], row["channel"]
    require(row["identity_matches"] and row["reviewed_by_owner"] and row["review"] == "eligible"
            and views[rid]["booking_state"] == "confirmed" and views[rid]["review"]["state"] == "eligible",
            "SQL and Organizer readback differ")
    require(debit[route] == sum(debit.values()) == 1 and pending["quota"] == before["quota"]
            and pending["registrations"][0]["status"] == "pending", "Pending or final quota mismatch")
    decision = decisions[0]
    require(decision["get"]["status"] == 200 and decision["get"]["response"]["resource_id"] == rid
            and decision["get"]["response"]["operation_id"] == decision["operation_id"], "Missing review receipt")
    require(batch_get["status"] == item_get["status"] == 200 and batch_get["response"]["batch_id"] == bid
            and batch_get["response"]["items"] == [item_get["response"]]
            and item_get["response"]["client_submission_id"] == item, "Assisted GET receipt mismatch")
    item_body = item_get["response"]
    require(after["batches"] == [{"batch_id": bid}] and after["items"] == [dict(client_submission_id=item,
            outcome=item_body["outcome"], code=item_body["code"], registration=item_body["registration_id"])],
            "Assisted receipt differs from SQL")
    if "response" in off:
        require(off["status"] == 200 and off["response"] == batch_get["response"], "Assisted POST/GET mismatch")
    if route == "online":
        require(online_get["status"] == 200 and online_get["response"]["operation_id"] == op
                and online_get["response"]["resource_id"] == rid and item_body["outcome"] == "duplicate"
                and item_body["code"] == "ALREADY_REGISTERED", "Online winner/assisted duplicate mismatch")
        if "response" in on:
            require(on["status"] == 200 and on["response"] == online_get["response"], "Online POST/GET mismatch")
    else:
        require(route == "offline" and item_body["outcome"] == "accepted" and item_body["registration_id"] == rid
                and on.get("status") == 409 and on["response"]["detail"]["code"] == "IMMUTABLE_CONFLICT"
                and online_get["status"] == 404, "Assisted winner/online conflict mismatch")
    require(summary["overlap_ms"] > 0 and len(proof["waiters"]) == 2, "Server-side overlap unverified")
    return summary


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("runtime_proof", type=Path)
    proof_file = p.parse_args().runtime_proof.resolve()
    out = proof_file.parent
    proof = json.loads(proof_file.read_text(encoding="utf-8"))
    require(proof["active"] == {"run": RUN, "source_sha": PRODUCT, "state": "READY"}, "Wrong strict proof")
    require(proof["api_launcher"] in (proof["api_process"]["ProcessId"], proof["api_process"]["ParentProcessId"])
            and proof["listeners"]["8759"] == proof["api_process"]["ProcessId"], "API lineage mismatch")
    require((CONTROLLER / ".nu-ben-evidence/evaluation/active.json").is_file(), "Controller missing")
    e = Evaluation(PRODUCT, "concurrent-intake", CONTROLLER, out)
    require(e.work.name == RUN and e.result["listeners"] == proof["listeners"], "Live run differs from strict proof")
    with (out / "attempt.json").open("x", encoding="utf-8") as f:
        json.dump(dict(case=e.root.name, runtime_proof=proof_file.name, utc=now()), f)
    try:
        finding = exercise(e, out)
        save(out / "RESULT.json", dict(status="INTEGRATION_VERIFIED", **finding))
    except Exception as exc:
        save(out / "RESULT.json", dict(status="FAILED" if (out / "ROOT-CHECKPOINT.json").exists() else "INCOMPLETE",
             product_sha=PRODUCT, run=RUN, case=e.root.name, error_type=type(exc).__name__,
             check=str(exc) if isinstance(exc, AssertionError) else None))
        raise


if __name__ == "__main__":
    main()
