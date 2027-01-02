"""Breaks for the new rate rule."""
import subprocess, sys
N='apps/edmc-plugin/EDFinder/edfinder_mining.py'; A='apps/api/src/edfinder_api/mining_sales.py'; C='apps/edmc-plugin/EDFinder/edfinder_choices.py'; X='apps/api/src/edfinder_api/my_data.py'; W='apps/web/src/lib/components/plugin-sent.ts'; G='apps/edmc-plugin/EDFinder/README.md'
M,S,D,R='tests/test_plugin_mining.py','tests/test_plugin_mining_sales.py','tests/test_plugin_mined.py','tests/test_mining_runs.py'
Q='sql/v3/migrations/071_v3_mining_sale.sql'; TD='tests/test_my_data.py'
B=[
('past from above 1 only',N,'progress is not None and progress < PAST_FROM','progress is not None and progress <= PAST_FROM',M,1),
('far past above 3 only',N,'progress is not None and progress >= FAR_PAST_FROM\n    near','progress is not None and progress > FAR_PAST_FROM\n    near',M,1),
('rank 86',N,'FAR_PAST_FROM, HIGH_RANK = 1.0, 3.0, 85','FAR_PAST_FROM, HIGH_RANK = 1.0, 3.0, 86',M,1),
('far alone is dear',N,'RATES[DEAR if high and far else USUAL]','RATES[DEAR if far else USUAL]',M,1),
('rank alone is the usual',N,'RATES[USUAL if near and not high else DEAR]','RATES[USUAL if near else DEAR]',M,1),
('not known is near',N,'    near = progress is not None and progress < PAST_FROM','    near = (progress or 0) < PAST_FROM',M,1),
('a count gone wrong is taken',N,' and LEAST_PROGRESS <= value <= MOST_PROGRESS','',M,1),
('short of its level is not known',N,'LEAST_PROGRESS, MOST_PROGRESS = -1.0','LEAST_PROGRESS, MOST_PROGRESS = 0.0',M,1),
('words: rank for past',N,'else PAST if here.progress >= PAST_FROM else AT_HIGH_RANK','else AT_HIGH_RANK',M,1),
('words: not known',N,'HOW_FAR_NOT_KNOWN if here.progress is None\n','PAST if here.progress is None\n',M,1),
('free: not at least',N,'bool(demand), why == WINS and','bool(demand), False and',M,1),
('free: own rate at least too',N,'own_for(visits, why, here, miner.rank)[0] is None)','True)',S,1),
('free: at least though it wants little',N,'if at_most != at_least else','if at_most or at_least else',M,1),
('free: rank says nothing',N,'RATES[FREE_DEAR if (rank or 0) >= HIGH_RANK else FREE]','RATES[FREE]',M,1),
('high rank teaches all',N,'        return HIGH if high else USUAL','        return USUAL',S,1),
('past teaches all',N,'>= FAR_PAST_FROM else THIS_ONE','>= FAR_PAST_FROM else USUAL',S,1),
('far teaches nobody',N,'    return FAR_ONE if high and here','    return THIS_ONE if high and here',S,1),
('far of a low rank teaches',N,'    return FAR_ONE if high and here','    return FAR_ONE if here',R,1),
('here only of the same kind',N,'(one.kind in OWN_POWERS if kind == THIS_ONE else one.kind == kind)','one.kind == kind',S,1),
('others go before here',N,'    if there is not None or kind == THIS_ONE:','    if kind == THIS_ONE:',S,1),
('the old rule is thrown away',N,'THIS_ONE if kind in KEPT_BEFORE else str(kind)','str(kind)',S,1),
('the old rule counts for all',N,'THIS_ONE if kind in KEPT_BEFORE','USUAL if kind in KEPT_BEFORE',S,1),
('a part is not clear',N,'        self._of_a_part(best)\n','',S,1),
('any part is its own',N,'A_PART = 0.8','A_PART = 0.1',S,1),
('of two lines the first',N,'if found[number] is None and len(fits) == 1:','if found[number] is None and fits:',S,1),
('more than the rate is its own',N,'A_PART <= one[1] * rate / sale.credits <= 1]','A_PART <= one[1] * rate / sale.credits]',S,1),
('match: middle of the two',N,'round(math.sqrt(math.prod(measured_here(here.progress, rank))))','RATES[USUAL]',S,1),
('progress is not sent',N,'"progress": here.progress, ','',D,1),
('words of what is sent: not named',C,', how far it is to its next level','',D,1),
('page of what is sent: not named',W,', how far it is to its next level','',D,1),
('guide of what is sent: not named',G,'how strongly, how far it is to its next level,\n  and what was done','how strongly,\n  and what was done',D,1),
('api: past from above 1',A,'progress < PAST_FROM','progress <= PAST_FROM',R,1),
('api: far above 3',A,'progress >= FAR_PAST_FROM','progress > FAR_PAST_FROM',R,1),
('api: rank',A,'>= HIGH_RANK','> HIGH_RANK',R,1),
('api: far at any rank',A,'return FAR if high and progress','return FAR if progress',R,1),
('api: not known is near',A,'if progress is not None and progress < PAST_FROM','if (progress or 0) < PAST_FROM',R,1),
('api: middle of two',A,'key=lambda rate: _apart(rate, low)','key=lambda rate: -_apart(rate, low)',R,1),
('api: powers mixed',A,'places.setdefault((one.system, one.power, one.stood), [])','places.setdefault((one.system, "Example Power", one.stood), [])',R,1),
('api: kinds mixed',A,'kinds.setdefault((one.power, one.alike), [])','kinds.setdefault(("Example Power", one.alike), [])',R,1),
('api: any progress taken',A,'ge=-1, le=100, allow_inf_nan=False','allow_inf_nan=True',R,1),
('api: ranks of everybody',A,'mining_sale WHERE owner_account_id = $1 AND power_rank IS NOT NULL','mining_sale WHERE $1::uuid IS NOT NULL AND power_rank IS NOT NULL',R,0),
('api: oldest rank',A,'ORDER BY power, journal_fid, sold_at DESC','ORDER BY power, journal_fid, sold_at',R,0),
('api: progress not kept',A,'sale.done_against, sale.progress, seen_at)','sale.done_against, None, seen_at)',R,0),
('not in the download',X,'"t.progress", ','',TD,0),
]
local='--local' in sys.argv; bad=0
for name,path,a,b,test,free in B:
    s=open(path).read()
    if name!='api: ranks of everybody': continue
    if s.count(a)<1: print('NOT THERE',name); bad+=1; continue
    if '--check' in sys.argv or bool(free)!=local: continue
    open(path,'w').write(s.replace(a,b))
    try: r=subprocess.run([sys.executable,'-m','pytest','-q','-x','-p','no:cacheprovider','--tb=no',test],capture_output=True,text=True)
    finally: open(path,'w').write(s)
    red=r.returncode==1
    print('RED  ' if red else 'GREEN',name,'|',([l for l in r.stdout.splitlines() if l.startswith(('FAILED','ERROR'))][:1] or [r.stdout[-200:]])[0][:150],flush=True); bad+=not red
print('not caught:',bad)
