"""Optional pytest plugin: fail instead of accessing any external service."""
import socket
import importlib

import httpx
import pytest
import requests


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    def blocked(*args, **kwargs):
        raise AssertionError("Network access is disabled in this test run")

    async def blocked_async(*args, **kwargs):
        return blocked()

    transports = [httpx]
    try:
        transports.append(importlib.import_module("httpx2"))
    except ImportError:
        pass
    for transport in transports:
        monkeypatch.setattr(transport.HTTPTransport, "handle_request", blocked)
        monkeypatch.setattr(transport.AsyncHTTPTransport, "handle_async_request", blocked_async)
    monkeypatch.setattr(requests.Session, "send", blocked)
    monkeypatch.setattr(socket, "create_connection", blocked)
