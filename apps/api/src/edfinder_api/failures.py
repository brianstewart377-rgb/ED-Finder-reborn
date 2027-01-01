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
the API's counts (state.metrics, said at /api/metrics): how many passes have failed
in a row, how many things went wrong in all since the API started, and where the
last one was. The half-hourly check on the Pi (deploy/eddn_check.py) reads that.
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
    return metrics.setdefault('background', {}).setdefault(work, {'in_a_row': 0, 'total': 0, 'last': ''})


def went_wrong(work: str, error: BaseException) -> str:
    """Something inside a pass failed and the pass went on. Counted; where it was, for the log."""
    counts, place = _counts(work), where(error)
    counts['total'] += 1
    counts['last'] = place
    return place


def pass_failed(work: str, error: BaseException) -> str:
    """A whole pass of a loop failed. Counted, and one more in a row; where, for the log."""
    place = went_wrong(work, error)
    _counts(work)['in_a_row'] += 1
    return place


def pass_went_well(work: str) -> None:
    """A pass ended without raising: the loop is not failing in a row any more."""
    _counts(work)['in_a_row'] = 0


def metric_lines() -> list[str]:
    """What /api/metrics says of the loops. ``where`` is a class, a code, a file and a line."""
    loops = sorted(metrics.get('background', {}).items())
    lines = ['# HELP ed_finder_background_failing_passes Passes of a loop inside the API that failed in a row; 0 is well',
             '# TYPE ed_finder_background_failing_passes gauge']
    lines += [f'ed_finder_background_failing_passes{{work="{work}"}} {counts["in_a_row"]}' for work, counts in loops]
    lines += ['# HELP ed_finder_background_failures_total What went wrong in a loop inside the API since it started',
              '# TYPE ed_finder_background_failures_total counter']
    lines += [f'ed_finder_background_failures_total{{work="{work}"}} {counts["total"]}' for work, counts in loops]
    lines += ['# HELP ed_finder_background_last_failure_info Where the last of them was: the kind of error, file and line',
              '# TYPE ed_finder_background_last_failure_info gauge']
    lines += [f'ed_finder_background_last_failure_info{{work="{work}",where="{_plain(counts["last"])}"}} 1'
              for work, counts in loops if counts['last']]
    return lines


def _plain(text: object) -> str:
    return ''.join(one if one.isalnum() or one in ' ./:=_-' else '_' for one in str(text))
