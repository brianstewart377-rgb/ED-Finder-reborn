"""How one message gets to one phone, by the standard for it (RFC 8030, 8291 and
8292, "Web Push").

The phone's browser gives the site an address with the company behind it. The site
packs a line so that only that phone can open it, signs that it comes from here, and
hands it in at that address. The company brings it to the phone. It sees that
ED-Finder sent this phone something, when, and from which network address; not what it says.
Nor which kind it is: every message is filled up to one length, and goes with the same
words about how long to keep it and how soon it is wanted. This code is public, so a
difference there would tell them.

**The site calls nobody else.** The address comes from a browser, so it could be any.
Only https, only the port that belongs to it, and only the three companies in
``SERVICES`` are taken: when a phone is switched on, and again before each message.
So no address can make the Pi call something in the owner's house. Where one of them
answers "look over there", nothing is followed.

**The site's own key** is a file that the deploy tool makes on the Pi
(deploy/edfinder_deploy.py, ``make_phone_key``). It is read each time it is needed and
never kept, logged or sent; the half of it that the phones know the site by is public.
Without the file there are no messages, and the page says so.

Packing needs only ``cryptography``, which the site has for other things. That it is
done right is held to the standard's own example in tests/test_phone_push.py.
"""
from __future__ import annotations

import asyncio
import base64
from datetime import datetime, timedelta
import json
from pathlib import Path
import re
import secrets
from typing import Final, Literal, Optional

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
import httpx

from edfinder_api.config import settings

GOOGLE: Final = "Google"
MOZILLA: Final = "Mozilla"
APPLE: Final = "Apple"
# Whose address it is, by the name of the computer in it. Apple has several.
SERVICES: Final = (
    (GOOGLE, re.compile(r"fcm\.googleapis\.com")),
    (MOZILLA, re.compile(r"updates\.push\.services\.mozilla\.com")),
    (APPLE, re.compile(r"(?:[a-z0-9-]+\.)+push\.apple\.com")),
)
# The whole of an address: https, a computer's name, and what comes after it. No
# port, no name and password, and no character that two programs read differently.
ADDRESS: Final = re.compile(r"(https://([a-z0-9.-]{1,253}))/[A-Za-z0-9._~:/?=&%+@,;!*'()$-]{1,900}")
KEY_LINE: Final = re.compile(rb"([0-9a-f]{64})\n?")

# What a message is filled up to, before it is packed.
ROOM: Final = 512
RECORD: Final = 4096
# How long the company may keep one for a phone that is switched off, and that a phone which
# sleeps is woken for it. The same for every message: see above.
KEEP_FOR: Final = timedelta(days=2)
URGENCY: Final = "high"
# How long the companies may believe that a message is from here: they take a day at most.
SIGNED_FOR: Final = timedelta(hours=12)
SECONDS_TO_ANSWER: Final = 10.0

# How it went.
TAKEN: Final = "taken"        # the company has it, and brings it
GONE: Final = "gone"          # there is no such phone any more
LATER: Final = "later"        # it has trouble of its own, or no answer came
REFUSED: Final = "refused"    # it does not want it so: something here is not right
Outcome = Literal["taken", "gone", "later", "refused"]


def service_of(address: str) -> Optional[str]:
    """Which of the companies the address is with; None for any other."""
    found = ADDRESS.fullmatch(address)
    return next((name for name, host in SERVICES if host.fullmatch(found[2])), None) if found else None


def text64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def raw64(text: str) -> bytes:
    """The bytes of a text as a browser writes them. ValueError for any other."""
    if re.fullmatch(r"[A-Za-z0-9_-]{1,200}", text) is None:
        raise ValueError("not such a text")
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def is_phone_key(raw: bytes) -> bool:
    """Whether it is a point on the curve, as a browser's key is."""
    try:
        return len(raw) == 65 and bool(ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw))
    except ValueError:
        return False


def site_key() -> Optional[ec.EllipticCurvePrivateKey]:
    """The site's own key, read now. None where there is none, or none that works."""
    try:
        with open(Path(settings.phone_messages_key_path), "rb") as handle:
            line = KEY_LINE.fullmatch(handle.read(100))
        return ec.derive_private_key(int(line[1], 16), ec.SECP256R1()) if line else None
    except (OSError, ValueError):
        return None


def public_half(key: ec.EllipticCurvePrivateKey) -> bytes:
    """What the phones know the site by."""
    return key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)


def _derived(salt: bytes, secret: bytes, what: bytes, length: int) -> bytes:
    return HKDF(hashes.SHA256(), length, salt, what).derive(secret)


def pack(text: bytes, phone_key: bytes, phone_secret: bytes, *, room: int = ROOM,
         once: Optional[ec.EllipticCurvePrivateKey] = None, salt: Optional[bytes] = None) -> bytes:
    """The text so that only that phone can read it (RFC 8291, in one record of RFC
    8188). ``once`` and ``salt`` are new for each message, and are given only to be
    held to the standard's example."""
    if len(text) > room:
        raise ValueError("longer than a message may be")
    once, salt = once or ec.generate_private_key(ec.SECP256R1()), salt or secrets.token_bytes(16)
    phone, mine = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), phone_key), public_half(once)
    shared = _derived(phone_secret, once.exchange(ec.ECDH(), phone), b"WebPush: info\0" + phone_key + mine, 32)
    # The 2 says that the text is over, and that this is the last piece. What follows is only there to fill up.
    filled = text + b"\2" + bytes(room - len(text))
    sealed = AESGCM(_derived(salt, shared, b"Content-Encoding: aes128gcm\0", 16)).encrypt(
        _derived(salt, shared, b"Content-Encoding: nonce\0", 12), filled, None)
    return salt + RECORD.to_bytes(4, "big") + bytes([len(mine)]) + mine + sealed


def signed(key: ec.EllipticCurvePrivateKey, address: str, now: datetime) -> str:
    """That it comes from this site, for this company alone and half a day (RFC 8292)."""
    def part(what: dict[str, object]) -> str:
        return text64(json.dumps(what, separators=(",", ":")).encode())

    company = ADDRESS.fullmatch(address)
    if company is None:
        raise ValueError("not an address of theirs")
    said = part({"typ": "JWT", "alg": "ES256"}) + "." + part({
        "aud": company[1], "exp": int((now + SIGNED_FOR).timestamp()), "sub": settings.cors_origins.split(",")[0].strip()})
    r, s = decode_dss_signature(key.sign(said.encode(), ec.ECDSA(hashes.SHA256())))
    signature = text64(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    return f"vapid t={said}.{signature}, k={text64(public_half(key))}"


def _how_it_went(status: int) -> Outcome:
    if 200 <= status < 300:
        return TAKEN
    if status in (404, 410):
        return GONE
    return LATER if status in (408, 425, 429) or status >= 500 else REFUSED


async def hand_in(address: str, phone_key: bytes, phone_secret: bytes, said: dict[str, str | int], *,
                  key: ec.EllipticCurvePrivateKey, now: datetime,
                  transport: Optional[httpx.AsyncBaseTransport] = None) -> tuple[Outcome, Optional[int]]:
    """One message to one phone: how it went, and the number the company answered
    with. ``transport`` is for tests."""
    if service_of(address) is None:
        return REFUSED, None
    headers = {
        "Authorization": signed(key, address, now),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(int(KEEP_FOR.total_seconds())),
        "Urgency": URGENCY,
    }
    body = pack(json.dumps(said, separators=(",", ":")).encode(), phone_key, phone_secret)
    try:
        # What it answers besides the number is not read, and no way that it names is followed.
        async with (asyncio.timeout(SECONDS_TO_ANSWER),
                    httpx.AsyncClient(follow_redirects=False, trust_env=False, transport=transport) as client,
                    client.stream("POST", address, headers=headers, content=body) as answer):
            return _how_it_went(answer.status_code), answer.status_code
    except (httpx.HTTPError, TimeoutError):
        return LATER, None
