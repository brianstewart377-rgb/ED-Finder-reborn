import collections, glob, os, sys
rows = [l.rstrip("\n").split("\t") for f in glob.glob(os.environ["EDF_PROFILE_DIR"] + "/*.tsv") for l in open(f)]
rows = [r for r in rows if len(r) == 5]
def table(title, key, most=45):
    t, n = collections.Counter(), collections.Counter()
    for r in rows: t[key(r)] += float(r[4]); n[key(r)] += 1
    print("PROFILE", title)
    for k, v in t.most_common(most): print("PROFILE  %8.1f s %6d x  %s" % (v, n[k], k))
table("by who and what", lambda r: "%-22s %-5s %s" % (r[0][:22], r[2], r[3]))
table("by file", lambda r: "%-40s %-18s %-5s %s" % (r[1].split("::")[0], r[0][:18], r[2], r[3]), 90)
