"""The Pi's updater, cut off at any moment as by a power cut: the same command, given
again, carries on to the end.

Nothing is written down about how far it came, so there is no such note to be wrong.
On 23 December 2026 the first version of this test found a listener that was gone for
good: Compose, killed while it replaced a container, leaves the old one under another
name and takes it for the new one the next time.

A file of its own so that it can run beside the other tests of the updater, on another
of GitHub's machines (tests/ci_share.py).
"""
from __future__ import annotations

import random

import pytest

from tests.helpers.a_pi import NEW
from tests.test_update_docker import database, everything_is_there, pi, pytestmark, store  # noqa: F401

# ruff: noqa: F811  (a fixture's name is an argument's name)


@pytest.mark.parametrize("seed", [1, 2])
def test_cut_off_at_any_moment_the_same_command_carries_on_to_the_end(pi, seed):
    """Killed with all it had started, a line further each time, and at some moment in the
    0.8 seconds after it. (Any longer, and it gets past most of its steps between two cuts.)"""
    moments, fingerprint, cuts = random.Random(seed), pi.publish(NEW), []
    for lines in range(1, 80):
        said = pi.cut_off(lines, moments.random() * 0.8, "go", NEW, fingerprint, "--here")
        if said is None:
            break
        result = pi.script("result")
        # Killed after its last word, before it had quite closed: it had done it all.
        if result.returncode == 0 and "\nDONE. " in result.stdout:
            break
        cuts.append(said.splitlines()[-1])
        # Where it was cut off is said, with the command to carry on.
        assert result.returncode == 1 and result.stdout.rstrip().endswith("go %s %s" % (NEW, fingerprint)), result.stdout
        assert "It was cut off before its end" in result.stdout
    import os
    with open(os.environ["RUNNER_TEMP"]+"/db.txt","a") as _f:
        _f.write("PROFILE-CUTS seed %d: %d cuts: %s\n" % (seed, len(cuts), " / ".join(c.strip()[:34] for c in cuts)))
    print("cut off at:", *cuts, sep="\n  ")
    assert len(cuts) >= 5, cuts
    everything_is_there(pi, NEW, fingerprint)
