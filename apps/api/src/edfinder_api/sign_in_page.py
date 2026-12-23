"""Where a sign-in that goes wrong lands: a page of the site, never raw data.

During a sign-in the browser itself goes to three of the API's addresses: the
one that sends it to Frontier, and the two Frontier may send it back to. If one
of those answered with an error as the API's other addresses do, the player
would be looking at raw data. So whatever stops a sign-in there, it ends on the
site's own page, ``/sign-in``, with one short word for what happened. The page
has the sentence for it (apps/web/src/lib/auth/sign-in-words.ts), and nothing
from Frontier or from the error itself is ever put in the address.

``to`` in that address is the page the player was on, so that "Try again" and
"Back" go there. It is one of the site's own, checked when the sign-in began
(``_safe_return_to``), and the page checks it again.
"""
from __future__ import annotations

from urllib.parse import urlencode

from fastapi import HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from edfinder_api.config import settings

PAGE = '/sign-in'

# The addresses a browser goes to by itself during a sign-in.
ADDRESSES = frozenset({
    '/api/v1/auth/frontier/login',
    '/api/v1/auth/frontier/callback',
    '/api/auth/frontier/callback',
})

# What can have happened. The page has a sentence for each; a test compares.
TOOK_TOO_LONG = 'took-too-long'          # The sign-in ran out, was opened twice, or began in another browser.
SAID_NO = 'said-no'                      # The player pressed "no" at Frontier.
FRONTIER_AWAY = 'frontier-away'          # Frontier did not answer, or not as it should.
NO_INVITE = 'no-invite'                  # Nobody we know, and no invite.
INVITE_GONE = 'invite-gone'              # The invite was used, ran out or was taken back on the way.
STOPPED = 'stopped'                      # The member's access was stopped.
UNLINKED = 'unlinked'                    # This Frontier account was unlinked from its ED-Finder account.
OWN_ACCOUNT = 'own-account'              # Linking: that Frontier account has an ED-Finder account of its own.
OWN_ACCOUNT_EMPTY = 'own-account-empty'  # The same, with nothing kept on it: it can be brought over.
COMMANDER_ELSEWHERE = 'commander-elsewhere'  # The commander belongs to another ED-Finder account.
BUSY = 'busy'                            # Too many tries in a minute.
NOT_READY = 'not-ready'                  # The site cannot take sign-ins now.
WENT_WRONG = 'went-wrong'                # Anything else.
WHY = frozenset({
    TOOK_TOO_LONG, SAID_NO, FRONTIER_AWAY, NO_INVITE, INVITE_GONE, STOPPED, UNLINKED, OWN_ACCOUNT,
    OWN_ACCOUNT_EMPTY, COMMANDER_ELSEWHERE, BUSY, NOT_READY, WENT_WRONG,
})

_BY_STATUS = {429: BUSY, 502: FRONTIER_AWAY, 503: NOT_READY}


class SignInProblem(HTTPException):
    """A sign-in that stopped, with the page's own word for why."""

    def __init__(self, why: str, status_code: int = 403) -> None:
        super().__init__(status_code, detail=why)
        self.why = why


def is_sign_in_address(request: Request) -> bool:
    return request.method == 'GET' and request.url.path in ADDRESSES


def remember_where_from(request: Request, return_to: str, *, state_spent: bool = False) -> None:
    """Keep the page the player was on, for the problem page to go back to.
    ``state_spent``: the sign-in's own cookie has done its work and can go."""
    request.state.sign_in_from = return_to
    request.state.sign_in_state_spent = state_spent


def why_of(error: Exception) -> str:
    if isinstance(error, SignInProblem):
        return error.why
    return _BY_STATUS.get(getattr(error, 'status_code', 500), WENT_WRONG)


def sign_in_page(request: Request, why: str) -> Response:
    query = {'why': why}
    came_from = getattr(request.state, 'sign_in_from', '/')
    if came_from != '/':
        query['to'] = came_from
    response = RedirectResponse(f'{PAGE}?{urlencode(query)}', status_code=302)
    response.headers['Cache-Control'] = 'no-store'
    if getattr(request.state, 'sign_in_state_spent', False):
        delete_state_cookie(response)
    return response


def delete_state_cookie(response: Response) -> None:
    response.delete_cookie(
        settings.auth_state_cookie_name,
        path='/api',
        secure=settings.auth_cookie_secure,
        httponly=True,
        samesite='lax',
    )
