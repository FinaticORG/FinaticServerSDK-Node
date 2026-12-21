#!/usr/bin/env python3
"""Finatic realtime protocol simulator: one scripted server every SDK's realtime client runs against.

Standard library only (Python 3.9+). It speaks the real wire protocol (a one-time ticket endpoint and
the WebSocket at /v1/stream) and plays the scenarios in realtime-sim.json. See realtime-protocol.md.

  python3 realtime_sim.py [--scenarios realtime-sim.json] [--port 0]

On start it prints one JSON line, {"port": N}, and serves until killed (or, with --exit-on-stdin-close,
until the parent closes stdin).
For a scenario <name> (the scenario is part of the path so one process serves a whole test run):

  POST /scenarios/<name>/ticket    the ticket endpoint -> {ticket, url, expiresAt}, or the scripted status
  WS   /scenarios/<name>/v1/stream the stream (ticket in the ?ticket= query parameter)
  GET  /scenarios/<name>/report    what happened: {ok, done, violations, sockets_opened, ...}
  GET  /scenarios                  the scenario names

A scenario `ok` only when every scripted socket ran to the end and the client broke no protocol rule
(unknown frame type, frame over 4096 bytes, missing subscriptionId, ticket reuse, an unscripted socket).
"""
import argparse
import asyncio
import base64
import hashlib
import json
import pathlib
import struct
import sys
import time
from urllib.parse import parse_qs, urlsplit

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE_BYTES = 4096
MAX_MESSAGES_PER_SECOND = 10
CLIENT_FRAME_TYPES = {"subscribe", "unsubscribe", "ping", "resume"}
STEP_TIMEOUT = 5.0


def matches(want, got):
    """`want` is a subset of `got` (objects partially, lists element by element, scalars equal)."""
    if isinstance(want, dict):
        return isinstance(got, dict) and all(k in got and matches(v, got[k]) for k, v in want.items())
    if isinstance(want, list):
        return isinstance(got, list) and len(want) == len(got) and all(matches(a, b) for a, b in zip(want, got))
    if isinstance(want, bool) or isinstance(got, bool):
        return want is got
    return want == got


class WsClosed(Exception):
    def __init__(self, code=1006):
        self.code = code


async def read_frame(reader):
    """One client frame -> (opcode, payload). Raises WsClosed on EOF."""
    try:
        head = await reader.readexactly(2)
        opcode = head[0] & 0x0F
        length = head[1] & 0x7F
        if length == 126:
            length = struct.unpack(">H", await reader.readexactly(2))[0]
        elif length == 127:
            length = struct.unpack(">Q", await reader.readexactly(8))[0]
        mask = await reader.readexactly(4) if head[1] & 0x80 else b"\0\0\0\0"
        data = bytearray(await reader.readexactly(length))
    except (asyncio.IncompleteReadError, ConnectionError):
        raise WsClosed(1006)
    for i in range(length):
        data[i] ^= mask[i % 4]
    return opcode, bytes(data)


def frame_bytes(opcode, payload=b""):
    n = len(payload)
    head = bytes([0x80 | opcode])
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack(">H", n)
    else:
        head += bytes([127]) + struct.pack(">Q", n)
    return head + payload


class Socket:
    """One accepted WebSocket: queues the client's frames, answers pings per policy."""

    def __init__(self, reader, writer, spec):
        self.reader, self.writer, self.spec = reader, writer, spec
        self.frames = asyncio.Queue()  # parsed client frames (not pings)
        self.pings = 0
        self.close_code = None  # set when the client closed
        self.closed = asyncio.Event()
        self.pongs_left = spec.get("pongs", None)  # None = always
        self.window_start = 0.0
        self.window_count = 0

    async def send_json(self, obj):
        self.writer.write(frame_bytes(0x1, json.dumps(obj).encode()))
        await self.writer.drain()

    async def send_raw(self, text):
        self.writer.write(frame_bytes(0x1, text.encode()))
        await self.writer.drain()

    async def close(self, code):
        try:
            self.writer.write(frame_bytes(0x8, struct.pack(">H", code)))
            await self.writer.drain()
            self.writer.close()
        except Exception:
            pass

    def abort(self):
        try:
            self.writer.transport.abort()
        except Exception:
            pass

    async def read_loop(self, scenario):
        try:
            while True:
                opcode, data = await read_frame(self.reader)
                if opcode == 0x8:
                    self.close_code = struct.unpack(">H", data[:2])[0] if len(data) >= 2 else 1005
                    break
                if opcode == 0x9:
                    self.writer.write(frame_bytes(0xA, data))
                    continue
                if opcode != 0x1:
                    scenario.violate(f"client sent a non-text frame (opcode {opcode})")
                    continue
                now = time.monotonic()
                if now - self.window_start >= 1.0:  # the server's fixed one-second window
                    self.window_start, self.window_count = now, 0
                self.window_count += 1
                if self.window_count > MAX_MESSAGES_PER_SECOND:
                    scenario.violate(f"client sent more than {MAX_MESSAGES_PER_SECOND} frames in one second")
                    await self.send_json({"type": "error", "code": "rate_limited", "message": "Too many messages"})
                    continue
                if len(data) > MAX_MESSAGE_BYTES:
                    scenario.violate("client frame over 4096 bytes")
                try:
                    msg = json.loads(data)
                except ValueError:
                    scenario.violate("client frame is not JSON")
                    continue
                if not isinstance(msg, dict) or msg.get("type") not in CLIENT_FRAME_TYPES:
                    scenario.violate(f"unknown client frame type: {str(data[:60])}")
                    continue
                if msg["type"] in ("subscribe", "unsubscribe") and not isinstance(msg.get("subscriptionId"), str):
                    scenario.violate(f"{msg['type']} without a string subscriptionId")
                if msg["type"] == "resume" and not (isinstance(msg.get("fromSequence"), int) and msg["fromSequence"] >= 0):
                    scenario.violate("resume without fromSequence >= 0")
                if msg["type"] == "ping":
                    self.pings += 1
                    if self.pongs_left is None or self.pongs_left > 0:
                        if self.pongs_left is not None:
                            self.pongs_left -= 1
                        await self.send_json({"type": "pong"})
                    continue
                await self.frames.put(msg)
        except WsClosed as closed:
            self.close_code = self.close_code or closed.code
        finally:
            self.closed.set()


class Scenario:
    def __init__(self, spec):
        self.spec = spec
        self.name = spec["id"]
        self.violations = []
        self.tickets_requested = 0
        self.sockets_opened = 0
        self.completed = 0
        self.close_codes = []  # per socket: the code the client closed with (None = the server closed first)
        self.used_tickets = set()
        self.issued = set()
        self.opened_at = []  # monotonic time each socket was accepted
        self.ended_at = []  # monotonic time each socket's script finished (server close/drop, or client close)

    def violate(self, text):
        self.violations.append(text)

    def report(self):
        scripted = len(self.spec.get("sockets", []))
        return {
            "ok": not self.violations and self.completed == scripted,
            "done": self.completed == scripted,
            "violations": self.violations,
            "tickets_requested": self.tickets_requested,
            "sockets_opened": self.sockets_opened,
            "client_close_codes": self.close_codes,
            # wait between the end of socket i and the acceptance of socket i+1, in ms
            "reconnect_delays_ms": [round((self.opened_at[i + 1] - self.ended_at[i]) * 1000)
                                    for i in range(min(len(self.ended_at), len(self.opened_at) - 1))],
        }

    async def run_socket(self, sock, index):
        """Play one socket's script; mark the scenario complete when it reaches the end."""
        script = self.spec["sockets"][index]["script"]
        reader_task = asyncio.ensure_future(sock.read_loop(self))
        try:
            for n, step in enumerate(script):
                await self.step(sock, step, f"socket {index} step {n}")
            self.completed += 1
        except Exception as error:  # a failed expect ends the scripted socket
            self.violate(f"socket {index}: {error}")
        finally:
            self.close_codes.append(sock.close_code)
            self.ended_at.append(time.monotonic())
            if sock.close_code is None and not sock.writer.is_closing():
                await sock.close(1000)
            reader_task.cancel()

    async def step(self, sock, step, where):
        if "send" in step:
            await sock.send_json(step["send"])
        elif "send_raw" in step:
            await sock.send_raw(step["send_raw"])
        elif "sleep_ms" in step:
            await asyncio.sleep(step["sleep_ms"] / 1000)
        elif "expect" in step:
            try:
                got = await asyncio.wait_for(sock.frames.get(), STEP_TIMEOUT)
            except asyncio.TimeoutError:
                raise AssertionError(f"{where}: no client frame within {STEP_TIMEOUT}s, wanted {step['expect']}")
            if not matches(step["expect"], got):
                raise AssertionError(f"{where}: wanted {json.dumps(step['expect'])}, got {json.dumps(got)}")
        elif "expect_exact" in step:
            try:
                got = await asyncio.wait_for(sock.frames.get(), STEP_TIMEOUT)
            except asyncio.TimeoutError:
                raise AssertionError(f"{where}: no client frame within {STEP_TIMEOUT}s, wanted {step['expect_exact']}")
            if got != step["expect_exact"]:
                raise AssertionError(f"{where}: wanted exactly {json.dumps(step['expect_exact'])}, got {json.dumps(got)}")
        elif "send_events" in step:
            spec = step["send_events"]
            for i in range(spec["count"]):
                await sock.send_json({
                    "type": "event",
                    "sequence": spec["from_sequence"] + i,
                    "subscriptionId": spec["subscriptionId"],
                    "event": {"schemaVersion": "v1", "eventId": spec["id"].format(n=i), "eventType": spec.get("eventType", "order.filled")},
                })
        elif "expect_pings" in step:
            deadline = time.monotonic() + STEP_TIMEOUT
            while sock.pings < step["expect_pings"]:
                if time.monotonic() > deadline:
                    raise AssertionError(f"{where}: {sock.pings} pings, wanted {step['expect_pings']}")
                await asyncio.sleep(0.01)
        elif "expect_no_frame_ms" in step:
            await asyncio.sleep(step["expect_no_frame_ms"] / 1000)
            if not sock.frames.empty():
                raise AssertionError(f"{where}: unexpected client frame {json.dumps(sock.frames.get_nowait())}")
        elif "expect_client_close" in step:
            try:
                await asyncio.wait_for(sock.closed.wait(), STEP_TIMEOUT)
            except asyncio.TimeoutError:
                raise AssertionError(f"{where}: the client did not close the socket")
            if sock.close_code != step["expect_client_close"]:
                raise AssertionError(f"{where}: client closed with {sock.close_code}, wanted {step['expect_client_close']}")
            if "pings" in step and sock.pings != step["pings"]:
                raise AssertionError(f"{where}: client sent {sock.pings} pings before closing, wanted {step['pings']}")
        elif "close" in step:
            await sock.close(step["close"])
        elif "drop" in step:
            sock.abort()  # no close frame: the client sees 1006
        else:
            raise AssertionError(f"{where}: unknown step {step}")


class Simulator:
    def __init__(self, scenarios):
        self.scenarios = {s["id"]: Scenario(s) for s in scenarios}

    async def handle(self, reader, writer):
        try:
            request = await reader.readuntil(b"\r\n\r\n")
        except Exception:
            writer.close()
            return
        lines = request.decode("latin1").split("\r\n")
        method, target, _ = lines[0].split(" ", 2)
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                key, value = line.split(":", 1)
                headers[key.strip().lower()] = value.strip()
        if int(headers.get("content-length", 0)):
            await reader.readexactly(int(headers["content-length"]))
        url = urlsplit(target)
        parts = [p for p in url.path.split("/") if p]
        try:
            if parts == ["scenarios"]:
                return await self.json(writer, 200, sorted(self.scenarios))
            if len(parts) >= 3 and parts[0] == "scenarios" and parts[1] in self.scenarios:
                scenario = self.scenarios[parts[1]]
                rest = "/".join(parts[2:])
                if rest == "report":
                    return await self.json(writer, 200, scenario.report())
                if rest == "ticket" and method == "POST":
                    return await self.ticket(writer, scenario, headers)
                if rest == "v1/stream" and headers.get("upgrade", "").lower() == "websocket":
                    return await self.stream(reader, writer, scenario, headers, parse_qs(url.query))
            await self.json(writer, 404, {"error": "not found"})
        except (ConnectionError, asyncio.CancelledError):
            writer.close()

    async def json(self, writer, status, body):
        data = json.dumps(body).encode()
        writer.write(f"HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {len(data)}\r\nConnection: close\r\n\r\n".encode() + data)
        await writer.drain()
        writer.close()

    async def ticket(self, writer, scenario, headers):
        n = scenario.tickets_requested
        scenario.tickets_requested += 1
        plan = scenario.spec.get("tickets", [])
        status = plan[n]["status"] if n < len(plan) else 200
        if status != 200:
            return await self.json(writer, status, {"errors": [{"code": "scripted_failure", "message": f"scripted {status}"}]})
        host = headers.get("host", "127.0.0.1")
        ticket = scenario.spec["ticket_value"].replace("{n}", str(n + 1)) if scenario.spec.get("ticket_value") else f"{scenario.name}-ticket-{n + 1}"
        scenario.issued.add(ticket)
        await self.json(writer, 200, {
            "ticket": ticket,
            "url": f"ws://{host}/scenarios/{scenario.name}/v1/stream" + (f"?{scenario.spec['ticket_url_query']}" if scenario.spec.get("ticket_url_query") else ""),
            "expiresAt": "2099-01-01T00:00:30Z",
        })

    async def first_frame_ticket(self, reader, scenario):
        """The ticket from the client's first text frame ({"type": "auth", "ticket": ...}), or None."""
        try:
            while True:
                opcode, data = await asyncio.wait_for(read_frame(reader), STEP_TIMEOUT)
                if opcode in (0x9, 0xA):
                    continue
                if opcode != 0x1:
                    return None
                msg = json.loads(data)
                if isinstance(msg, dict) and msg.get("type") == "auth" and isinstance(msg.get("ticket"), str):
                    return msg["ticket"]
                return None
        except (asyncio.TimeoutError, WsClosed, ValueError):
            return None

    async def stream(self, reader, writer, scenario, headers, query):
        ticket = (query.get("ticket") or [None])[0]
        index = scenario.sockets_opened
        scenario.sockets_opened += 1
        key = headers.get("sec-websocket-key", "")
        accept = base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()
        writer.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      f"Sec-WebSocket-Accept: {accept}\r\n\r\n").encode())
        await writer.drain()
        sockets = scenario.spec.get("sockets", [])
        spec = sockets[index] if index < len(sockets) else None
        # The server accepts first and closes with a code, so the client always sees the code.
        if spec is None:
            scenario.violate(f"unscripted socket {index} (the client reconnected more often than the scenario allows)")
            await Socket(reader, writer, {}).close(1011)
            return
        scenario.opened_at.append(time.monotonic())
        sock = Socket(reader, writer, spec)
        if not ticket:
            # The current protocol sends the ticket as the first frame, {"type": "auth", "ticket": "..."}, so it never
            # reaches a proxy or access log. The ?ticket= query parameter is still accepted for one release.
            ticket = await self.first_frame_ticket(reader, scenario)
        if not ticket:
            scenario.violate("socket opened without a ticket (no ticket query parameter and no first auth frame)")
        elif ticket not in scenario.issued:
            scenario.violate("the ticket sent is not the ticket that was issued (encoding?)")
        elif ticket in scenario.used_tickets:
            scenario.violate(f"ticket reused: {ticket}")
            await sock.close(4401)
            return
        else:
            scenario.used_tickets.add(ticket)
        if scenario.tickets_requested < scenario.sockets_opened:
            scenario.violate("socket opened without a fresh ticket request")
        await scenario.run_socket(sock, index)


async def main_async(args):
    path = pathlib.Path(args.scenarios)
    doc = json.loads(path.read_text())
    sim = Simulator(doc["scenarios"])
    server = await asyncio.start_server(sim.handle, "127.0.0.1", args.port)
    port = server.sockets[0].getsockname()[1]
    print(json.dumps({"port": port}), flush=True)
    if args.exit_on_stdin_close:
        loop = asyncio.get_running_loop()
        reader = asyncio.StreamReader()
        await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
        await reader.read()  # the parent closed stdin: stop
    else:
        await server.serve_forever()


def main():
    here = pathlib.Path(__file__).resolve().parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--scenarios", default=str(here / "realtime-sim.json"))
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--exit-on-stdin-close", action="store_true", help="stop when stdin closes (for a parent test process)")
    try:
        asyncio.run(main_async(parser.parse_args()))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
