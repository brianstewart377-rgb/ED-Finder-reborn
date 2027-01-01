"""Where an error came from, for the log; and a count of the API's own work that fails.

**Where.** A log line about a caught error used to keep only the error's class:
"a pass failed (KeyError)", and not which line of ours it came from. The error's
own words stay out of the log on purpose: they can hold a member's data, a key or
the database's table names. The file and the line hold nobody's data, so ``where``
gives the class, the database's own code if there is one, and the innermost line
of ED-Finder's code that the error passed through. Never the error's words.

**The count.** Two loops run inside the API for as long as it lives: the carrier
reader and the phone messages. Each catches whatever a pass raises and goes round
again, so that one bad pass does not end it. Nobody reads that log, so a loop could
fail at every pass for weeks while the site looked well. Each loop now keeps, in
the API's counts (state.metrics, said at /api/metrics): how often in a row it has
failed, how many things went wrong in all since the API started, and where the
last one was. The half-hourly check on the Pi (deploy/eddn_check.py) reads that.
"In a row" is of its passes, or of its tries at the work itself where a loop is idle
between them (pass_failed says why).
"""
from __future__ import annotations

from pathlib import Path
from typing import Final

from edfinder_api.state import metrics

OURS: Final = Path(__file__).resolve().parent
# The loops, by the words the log and the Pi's check know them by.
CARRIER_READER: Final = 'carrier reader'
PHONE_MESSAGES: Final = 'phone messages'


def where(error: BaseException) -> str:
    """'KeyError at phones/sender.py:131': the class, the database's code, our line."""
    sqlstate = getattr(error, 'sqlstate', None)
    label = f'{type(error).__name__}{f" sqlstate={sqlstate}" if sqlstate else ""}'
    place = None
    step = error.__traceback__
    while step is not None:
        try:
            inside = Path(step.tb_frame.f_code.co_filename).resolve().relative_to(OURS)
        except (ValueError, OSError):
            inside = None
        if inside is not None:
            place = f'{inside.as_posix()}:{step.tb_lineno}'
        step = step.tb_next
    return f'{label} at {place}' if place else label


def _counts(work: str) -> dict[str, object]:
    return metrics.setdefault('background', {}).setdefault(
        work, {'passes': 0, 'tries': 0, 'trying': False, 'total': 0, 'last': ''})


def in_a_row(work: str) -> int:
    """How often in a row a loop has failed: its passes, or its tries at the work itself."""
    counts = _counts(work)
    return max(counts['passes'], counts['tries'])


def went_wrong(work: str, error: BaseException) -> str:
    """Something inside a pass failed and the pass went on. Counted; where it was, for the log."""
    counts, place = _counts(work), where(error)
    counts['total'] += 1
    counts['last'] = place
    return place


def trying(work: str) -> None:
    """This pass has found something to do and begins on it. A pass that fails from
    here on is a try that failed; one that failed before (the database away, say)
    is only a failed pass."""
    _counts(work)['trying'] = True


def pass_failed(work: str, error: BaseException) -> str:
    """A whole pass of a loop failed. Counted, and one more in a row; where, for the log.

    Two rows are kept, because a loop with little to do is idle between its tries.
    The carrier reader reads one commander, and if that read breaks, the same
    commander is not due again for a quarter of an hour: fourteen passes with
    nobody due come between two broken reads. Were an idle pass to end the row,
    a reader whose every read breaks would never be three in a row."""
    counts, place = _counts(work), went_wrong(work, error)
    counts['passes'] += 1
    if counts['trying']:
        counts['tries'] += 1
    counts['trying'] = False
    return place


def pass_went_well(work: str, did_its_work: bool = True) -> None:
    """A pass ended without raising, so passes are not failing in a row any more.
    ``did_its_work``: it had something to do and brought it to one of its own
    endings, which ends the row of failed tries too. A pass with nothing to do
    leaves that row as it is."""
    counts = _counts(work)
    counts['passes'] = 0
    if did_its_work:
        counts['tries'] = 0
    counts['trying'] = False


def metric_lines() -> list[str]:
    """What /api/metrics says of the loops. ``where`` is a class, a code, a file and a line."""
    loops = sorted(metrics.get('background', {}).items())
    lines = ['# HELP ed_finder_background_failing_in_a_row Times in a row that a loop inside the API failed; 0 is well',
             '# TYPE ed_finder_background_failing_in_a_row gauge']
    lines += [f'ed_finder_background_failing_in_a_row{{work="{_plain(work)}"}} {in_a_row(work)}' for work, _ in loops]
    lines += ['# HELP ed_finder_background_failures_total What went wrong in a loop inside the API since it started',
              '# TYPE ed_finder_background_failures_total counter']
    lines += [f'ed_finder_background_failures_total{{work="{_plain(work)}"}} {counts["total"]}' for work, counts in loops]
    lines += ['# HELP ed_finder_background_last_failure_info Where the last of them was: the kind of error, file and line',
              '# TYPE ed_finder_background_last_failure_info gauge']
    lines += [f'ed_finder_background_last_failure_info{{work="{_plain(work)}",where="{_plain(counts["last"])}"}} 1'
              for work, counts in loops if counts['last']]
    return lines


def _plain(text: object) -> str:
    return ''.join(one if one.isalnum() or one in ' ./:=_-' else '_' for one in str(text))
