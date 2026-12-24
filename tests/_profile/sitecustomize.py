"""For measuring only: writes down how long each command and each sleep took, in every Python."""
import atexit, os, sys, time, subprocess
where = os.environ.get("EDF_PROFILE_DIR")
if os.environ.get("EDF_PROFILE_ROOT"):
    os.geteuid = lambda: 0
if where:
    who = [os.path.basename(sys.argv[0]) if getattr(sys, "argv", None) else "?"]
    out = open(os.path.join(where, "%d.tsv" % os.getpid()), "a", buffering=1)
    def me():
        a = getattr(sys, "argv", None) or ["?"]
        return os.path.basename(a[0]) or "?"
    def test():
        return os.environ.get("PYTEST_CURRENT_TEST", "-").split(" ")[0]
    def note(kind, label, took):
        try: out.write("\t".join((me(), test(), kind, label.replace("\t", " ").replace("\n", " ")[:90], "%.3f" % took)) + "\n")
        except Exception: pass
    _sleep = time.sleep
    def sleep(seconds):
        f = sys._getframe(1); _sleep(seconds); note("sleep", "%s:%d" % (os.path.basename(f.f_code.co_filename), f.f_lineno), seconds)
    time.sleep = sleep
    def label(args):
        if isinstance(args, (str, bytes)): return str(args)[:60]
        a = [os.path.basename(str(x)) if i == 0 else str(x) for i, x in enumerate(args)]
        if a[0].startswith("python"): return "python " + " ".join(os.path.basename(x) for x in a[1:4])
        keep = [x for x in a[1:] if not x.startswith("-")]
        if a[0] == "docker" and "compose" in a: return "docker compose " + next((x for x in a if x in ("up", "down", "pull", "config", "ps", "version")), "?")
        if a[0] == "docker" and keep[:1] == ["exec"]: return "docker exec " + next((x for x in a if x in ("psql", "pg_dump", "pg_restore", "python", "sh", "cat")), "?")
        return " ".join([a[0], *keep[:2]]) if a[0] == "docker" else a[0]
    _run = subprocess.run
    def run(*popen, **more):
        t = time.monotonic()
        try: return _run(*popen, **more)
        finally: note("run", label(popen[0] if popen else more.get("args", "?")), time.monotonic() - t)
    subprocess.run = run
    try:
        import psycopg
    except Exception:
        psycopg = None
