import shlex, subprocess, os
from pathlib import Path
import pytest
from tests.test_mining_markets import *
from tests.test_mining_markets import night, pi, template  # noqa
@pytest.mark.db
def test_look(night, capsys):
    run(night, list(night.records.values()))
    words = shlex.split(Path("look.txt").read_text()); cs = [x for i, w in enumerate(words) if w == "-c" for x in ("-c", words[i+1])]
    done = subprocess.run(["psql", "-X", "-q", "-P", "pager=off", "-d", night.conninfo, *cs], capture_output=True, text=True)
    n=night.one("SELECT avg(pg_column_size(m.*)) FROM v3_state.mining_market m")
    with capsys.disabled(): print("\nLOOK\n"+done.stdout+done.stderr, "bytes a row", n)
    assert done.returncode == 0 and "ERROR" not in done.stderr
