"""How a message is packed for one phone, and whom the site calls for it:
edfinder_api/phones/push.py. No database and no network.

What must hold: the packing is the standard's own; only the phone can read it, and nothing of
it, not its length and not how soon it is wanted, tells the company which kind it is; no address
that a browser could send makes the site call anybody but the three companies; and the address of
a phone is in no log and no error report.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import subprocess
import sys

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
import httpx
import pytest

os.environ.setdefault("CORS_ORIGINS", "https://phones-test.invalid")

from edfinder_api.config import settings  # noqa: E402
from edfinder_api.phones import push  # noqa: E402

NOW = datetime(2026, 12, 27, 12, tzinfo=timezone.utc)
CHROME = "https://fcm.googleapis.com/fcm/send/dQw4w9WgXcQ:APA91bE-made_up"
FIREFOX = "https://updates.push.services.mozilla.com/wpush/v2/gAAAAABnmade-up_="
IPHONE = "https://web.push.apple.com/QGmade-up_"
# RFC 8291, appendix A: a phone's two keys, the key and the salt of one message, and what comes out.
EXAMPLE = {
    "says": b"When I grow up, I want to be a watermelon",
    "phone_key": "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
    "phone_half": "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
    "phone_secret": "BTBZMqHH6r4Tts7J_aSIgg",
    "once": "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
    "salt": "DGv6ra1nlYgDCS1FRnbzlw",
    "packed": "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95b"
              "Qpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
}
PHONE_KEY, PHONE_SECRET = push.raw64(EXAMPLE["phone_key"]), push.raw64(EXAMPLE["phone_secret"])


def a_key(text: str) -> ec.EllipticCurvePrivateKey:
    return ec.derive_private_key(int.from_bytes(push.raw64(text), "big"), ec.SECP256R1())


def opened(packed: bytes) -> bytes:
    """What the phone does: RFC 8291 from its side, with the half of its key that never leaves it."""
    salt, theirs = packed[:16], packed[21:21 + packed[20]]
    assert int.from_bytes(packed[16:20], "big") >= len(packed) - 86
    shared = a_key(EXAMPLE["phone_half"]).exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), theirs))

    def derived(salt, secret, what, length):
        return HKDF(hashes.SHA256(), length, salt, what).derive(secret)
    secret = derived(PHONE_SECRET, shared, b"WebPush: info\0" + PHONE_KEY + theirs, 32)
    text = AESGCM(derived(salt, secret, b"Content-Encoding: aes128gcm\0", 16)).decrypt(
        derived(salt, secret, b"Content-Encoding: nonce\0", 12), packed[21 + packed[20]:], None).rstrip(b"\0")
    assert text.endswith(b"\2")
    return text[:-1]


# -- packing ------------------------------------------------------------------------------


def test_it_is_packed_as_in_the_standards_own_example():
    packed = push.pack(EXAMPLE["says"], PHONE_KEY, PHONE_SECRET, room=len(EXAMPLE["says"]),
                       once=a_key(EXAMPLE["once"]), salt=push.raw64(EXAMPLE["salt"]))
    assert push.text64(packed) == EXAMPLE["packed"] and opened(packed) == EXAMPLE["says"]


def test_the_phone_reads_it_and_every_message_is_as_long_as_every_other():
    texts = [b"{}", b"Your carrier can jump again", "Señor Ångström".encode(), b"x" * push.ROOM]
    packed = [push.pack(text, PHONE_KEY, PHONE_SECRET) for text in texts]
    assert [opened(one) for one in packed] == texts and len({len(one) for one in packed}) == 1
    # The same line twice is not the same twice: new keys for each.
    assert push.pack(b"{}", PHONE_KEY, PHONE_SECRET)[:80] != packed[0][:80]
    with pytest.raises(ValueError):
        push.pack(b"x" * (push.ROOM + 1), PHONE_KEY, PHONE_SECRET)


@pytest.mark.parametrize("raw", [b"", bytes(65), b"\x04" + bytes(64), PHONE_KEY[:-1], b"\x02" + PHONE_KEY[1:33], PHONE_KEY + b"\0"])
def test_what_is_no_key_of_a_browsers_is_known(raw):
    assert not push.is_phone_key(raw) and push.is_phone_key(PHONE_KEY)


@pytest.mark.parametrize("text", ["", "a b", "a+b/", "é", "a" * 201, "abc\n"])
def test_a_text_that_no_browser_writes_is_refused(text):
    with pytest.raises(ValueError):
        push.raw64(text)


# -- whom the site calls ------------------------------------------------------------------


def test_the_three_companies_are_known():
    assert [push.service_of(one) for one in (CHROME, FIREFOX, IPHONE, "https://a-1.b.push.apple.com/x")] == [
        "Google", "Mozilla", "Apple", "Apple"]


@pytest.mark.parametrize("address", [
    # In the house, or on the Pi itself.
    "https://192.168.1.1/fcm/send/x", "https://127.0.0.1/x", "https://localhost/x", "https://[::1]/x", "https://10.0.0.5/x",
    "https://169.254.169.254/latest", "https://edfinder-api:8000/x", "https://router.local/x", "https://3232235777/x",
    # Not https, or another door of the right house.
    "http://fcm.googleapis.com/fcm/send/x", "ftp://fcm.googleapis.com/x", "file:///etc/passwd", "//fcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x", "https://fcm.googleapis.com:443/x", "https://web.push.apple.com:22/x",
    # Names that only look right.
    "https://fcm.googleapis.com.example.org/x", "https://example.org/https://fcm.googleapis.com/x", "https://xfcm.googleapis.com/x",
    "https://push.apple.com/x", "https://evilpush.apple.com/x", "https://web.push.apple.com.example.org/x", "https://apple.com/x",
    "https://updates-push-services-mozilla.com/x", "https://googleapis.com/x", "https://fcm.googleapis.com./x",
    "https://.push.apple.com/x", "https://FCM.googleapis.com/x",
    # Two programs could read these differently.
    "https://fcm.googleapis.com@192.168.1.1/x", "https://192.168.1.1@fcm.googleapis.com/x", "https://u:p@fcm.googleapis.com/x",
    "https://192.168.1.1\\@fcm.googleapis.com/x", "https://fcm.googleapis.com\\.example.org/x", "https://fcm.googleapis.com/x\n",
    "https://fcm.googleapis.com/x\r\nHost: 192.168.1.1", "https://fcm.goo\tgleapis.com/x", " https://fcm.googleapis.com/x",
    "https://fcm.googleapis.com/x y", "https://fcm.googleapis.com/x#y", "https://fcm。googleapis.com/x", "https://fcm.googleapis.com",
    "https://fcm.googleapis.com/", "https:/fcm.googleapis.com/x", "https://fcm.googleapis.com/" + "x" * 901, "", "x",
])
def test_nobody_else_is_ever_called(address):
    called = []

    def anybody(request):
        called.append(request)
        return httpx.Response(201)
    assert push.service_of(address) is None
    assert handed_in(address, anybody) == ("refused", None) and called == []


def handed_in(address, answers, key=None, says="Your carrier can jump again"):
    async def run():
        return await push.hand_in(
            address, PHONE_KEY, PHONE_SECRET, {"says": says}, key=key or ec.generate_private_key(ec.SECP256R1()),
            now=NOW, transport=httpx.MockTransport(answers))
    return asyncio.run(run())


@pytest.mark.parametrize("status, outcome", [
    (201, "taken"), (200, "taken"), (202, "taken"), (404, "gone"), (410, "gone"), (429, "later"), (500, "later"), (503, "later"),
    (400, "refused"), (401, "refused"), (403, "refused"), (413, "refused"), (301, "refused"), (307, "refused")])
def test_what_became_of_it_and_no_way_that_is_named_is_followed(status, outcome):
    called = []

    def company(request):
        called.append(str(request.url))
        return httpx.Response(status, headers={"Location": "http://192.168.1.1/"}, text="x" * 100)
    assert handed_in(CHROME, company) == (outcome, status) and called == [CHROME]


def test_no_answer_is_no_answer(monkeypatch):
    def broken(request):
        raise httpx.ConnectError("no way there")
    assert handed_in(CHROME, broken) == ("later", None)

    async def never(request):
        await asyncio.sleep(60)
    monkeypatch.setattr(push, "SECONDS_TO_ANSWER", 0.05)
    assert handed_in(CHROME, never) == ("later", None)


@pytest.mark.parametrize("address", [CHROME, FIREFOX, IPHONE])
def test_what_the_company_is_given_has_nothing_readable_and_is_signed_for_it_alone(address):
    seen = []

    def company(request):
        seen.append((dict(request.headers), request.content))
        return httpx.Response(201)
    key = ec.generate_private_key(ec.SECP256R1())
    assert handed_in(address, company, key) == ("taken", 201)
    assert handed_in(address, company, key, says="Your claim runs out in 2 days") == ("taken", 201)
    (headers, body), (other, other_body) = seen
    assert headers["content-encoding"] == "aes128gcm" and (headers["ttl"], headers["urgency"]) == ("172800", "high")
    # The two kinds cannot be told apart by anything that goes with them.
    assert {**headers, "authorization": ""} == {**other, "authorization": ""} and len(body) == len(other_body)
    assert len(headers["authorization"]) == len(other["authorization"])
    assert b"carrier" not in body and b"carrier" not in repr(headers).encode() and json.loads(opened(body)) == {
        "says": "Your carrier can jump again"}
    # RFC 8292: a signature for this company, for half a day, by the key that the phones know.
    token, known = (one.split("=", 1)[1] for one in headers["authorization"].removeprefix("vapid ").split(", "))
    head, said, signature = token.split(".")
    assert json.loads(push.raw64(head)) == {"typ": "JWT", "alg": "ES256"}
    assert json.loads(push.raw64(said)) == {
        "aud": address[:address.index("/", 8)], "exp": int(NOW.timestamp()) + 12 * 3600, "sub": settings.cors_origins.split(",")[0]}
    raw = push.raw64(signature)
    whose = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), push.raw64(known))
    assert len(raw) == 64 and push.raw64(known) == push.public_half(key)
    pair = encode_dss_signature(int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big"))
    whose.verify(pair, f"{head}.{said}".encode(), ec.ECDSA(hashes.SHA256()))
    with pytest.raises(InvalidSignature):
        whose.verify(pair, f"{head}.{said}x".encode(), ec.ECDSA(hashes.SHA256()))


# -- what is written down -------------------------------------------------------------------


@pytest.mark.parametrize("status", [201, 410, 403, 503])
def test_the_address_is_in_no_line_of_the_log(caplog, status):
    """The whole log, at the level the site has it: httpx writes a line of its own for each call."""
    caplog.set_level(logging.INFO)
    assert handed_in(CHROME, lambda request: httpx.Response(status))[1] == status
    logging.getLogger("somebody else's").info("this one is seen")
    assert "this one is seen" in caplog.text and "APA91b" not in caplog.text and "googleapis" not in caplog.text


def test_the_address_is_in_no_error_report():
    """Asked of the error reporter itself, as the API starts it: a message goes, and then something
    else goes wrong. Nothing is sent; the address of the reports is made up."""
    code = """
import asyncio, json, sentry_sdk
from sentry_sdk.transport import Transport
sent = []
class Kept(Transport):
    def capture_envelope(self, envelope): sent.extend(item.payload.json for item in envelope.items)
    def flush(self, *_, **__): pass
    def kill(self): pass
start = sentry_sdk.init
sentry_sdk.init = lambda **how: start(**how, transport=Kept)
from edfinder_api import config
import httpx, logging
from tests.test_phone_push import CHROME, handed_in
sentry_sdk.add_breadcrumb(category="another", message="this one is kept")
handed_in(CHROME, lambda request: httpx.Response(201))
sentry_sdk.capture_message("something else went wrong")
sentry_sdk.flush()
text = json.dumps(sent, default=str)
print("something else went wrong" in text, "this one is kept" in text, "APA91b" in text)
"""
    root = Path(__file__).resolve().parents[1]
    done = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, text=True, timeout=60, cwd=root,
        env={**os.environ, "PYTHONPATH": os.pathsep.join([str(root / "apps" / "api" / "src"), str(root)]),
             "SENTRY_DSN": "https://made-up@errors.invalid/1"})
    assert done.stdout.split() == ["True", "True", "False"], done.stderr


# -- the site's own key -------------------------------------------------------------------


def test_the_key_that_the_deploy_tool_makes_is_the_one_that_is_read(tmp_path, monkeypatch):
    from tests.test_deploy_tool import settings as deploy_settings, tool

    folder = tmp_path / "keys"
    folder.mkdir(mode=0o700)
    monkeypatch.setattr(settings, "phone_messages_key_path", str(folder / tool.PHONE_KEY))
    assert push.site_key() is None
    tool.make_phone_key(deploy_settings(EDFINDER_KEYS_DIR=str(folder)))
    key = push.site_key()
    assert key.private_numbers().private_value == int((folder / tool.PHONE_KEY).read_text(), 16)
    half = push.public_half(key)
    assert push.is_phone_key(half) and len(push.text64(half)) == 87
    # It is the file that the live site is shown, under the name that the deploy tool gives it.
    assert type(settings).model_fields["phone_messages_key_path"].default == f"/run/edfinder-keys/{tool.PHONE_KEY}"


@pytest.mark.parametrize("line", ["", "0" * 64, "f" * 64, "ab" * 31, "AB" * 32, "ab" * 32 + "\n\n", "ab" * 32 + " more", "-----BEGIN"])
def test_a_file_that_is_no_key_is_none(tmp_path, monkeypatch, line, caplog, capsys):
    (tmp_path / "key").write_text(line)
    monkeypatch.setattr(settings, "phone_messages_key_path", str(tmp_path / "key"))
    assert push.site_key() is None and not caplog.text and capsys.readouterr() == ("", "")
    monkeypatch.setattr(settings, "phone_messages_key_path", str(tmp_path))
    assert push.site_key() is None


def test_the_site_sends_from_one_place_only():
    """Nothing else in the site hands in a message: so nothing goes round the list of companies."""
    source = Path(push.__file__).parents[1]
    names = {str(path.relative_to(source)) for path in source.rglob("*.py") if "hand_in(" in path.read_text(encoding="utf-8")}
    assert names == {"phones/push.py", "phones/sender.py"}
