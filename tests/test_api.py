import asyncio
from threading import Event
from fastapi.testclient import TestClient
from uuid import uuid4

import pytest
import app.simulator as simulator

from app.main import app


client = TestClient(app)


def test_simulator_waits_for_database_work_on_cancellation(monkeypatch):
    started = Event()
    finish = Event()

    def slow_generate():
        started.set()
        finish.wait(timeout=5)
        return None

    monkeypatch.setattr(simulator, "generate_one_ball", slow_generate)

    async def run():
        task = asyncio.create_task(simulator.publish_one_ball())
        try:
            assert await asyncio.to_thread(started.wait, 2)
            task.cancel()
            await asyncio.sleep(0.05)
            assert not task.done()
        finally:
            finish.set()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(run())


def auth_headers(email="fan@example.com", password="Password123"):
    signup = client.post("/api/auth/signup", json={"email": email, "password": password, "name": "Test Fan"})
    if signup.status_code not in (200, 201):
        login = client.post("/api/auth/login", json={"email": email, "password": password})
        assert login.status_code == 200
        token = login.json()["token"]
    else:
        token = signup.json()["token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_contract():
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert client.get("/api/matches").status_code == 200
    assert client.get("/api/matches/demo/balls?since=0").status_code == 200


def test_signup_login_and_duplicate():
    email = f"contract-{uuid4().hex}@example.com"
    signup = client.post("/api/auth/signup", json={"email": email, "password": "Password123", "name": "Contract Fan"})
    assert signup.status_code in (200, 201)
    assert signup.json()["user"]["role"] == "fan"
    duplicate = client.post("/api/auth/signup", json={"email": email, "password": "Password123"})
    assert duplicate.status_code == 409
    login = client.post("/api/auth/login", json={"email": email, "password": "Password123"})
    assert login.status_code == 200
    assert "token" in login.json()


def test_prediction_duplicate_and_chat():
    headers = auth_headers(f"prediction-{uuid4().hex}@example.com")
    over = 100 + len(uuid4().hex) % 100
    first = client.post(
        "/api/matches/demo/predictions",
        headers=headers,
        json={"innings": 1, "over": over, "bucket": "6-10"},
    )
    assert first.status_code in (200, 201)
    duplicate = client.post(
        "/api/matches/demo/predictions",
        headers=headers,
        json={"innings": 1, "over": over, "bucket": "11+"},
    )
    assert duplicate.status_code == 409

    chat_headers = auth_headers(f"chat-{uuid4().hex}@example.com")
    allowed = client.post("/api/matches/demo/chat", headers=chat_headers, json={"text": "Great match"})
    assert allowed.status_code in (200, 201)
    blocked = client.post("/api/matches/demo/chat", headers=chat_headers, json={"text": "You are an idiot"})
    assert blocked.status_code == 422


def test_grounded_ask():
    response = client.post("/api/matches/demo/ask", json={"question": "What is the current score?"})
    assert response.status_code == 200
    assert "answer" in response.json()
    unsupported = client.post("/api/matches/demo/ask", json={"question": "What will happen tomorrow?"})
    assert unsupported.status_code == 200
    assert "does not contain" in unsupported.json()["answer"]
