"""Each rule broken by hand once: applies one change, runs the tests named, wants them red, puts the file back."""
import subprocess, sys
H='apps/importer/src/spansh_delta/haul_markets.py'; M='apps/importer/src/spansh_delta/mining_markets.py'
L='apps/eddn_v3/src/edfinder_observe/market_seen.py'; A='apps/api/src/edfinder_api/mining_places.py'
R='apps/api/src/edfinder_api/routers/mining.py'; S='sql/v3/migrations/070_v3_mining_market.sql'; G='shared_contracts/mined_goods.py'
TM='tests/test_mining_markets.py'; TL='tests/test_eddn_v3_market_seen.py'; TP='tests/test_mining_places.py'
ONLY='--only' in sys.argv
B=[
('demand 1 counts (file)',H,'demand > NO_DEMAND','demand >= NO_DEMAND',TM),
('any system, power or not',M,'return self.goods if known else frozenset()','return self.goods',TM),
('no 180 days',M,'station.market_updated_at < self.since','False',TM),
('older replaces newer',M,'have[0] > station.market_updated_at','False',TM),
('always written',M,'have[0] < station.market_updated_at or have[1] < mined_goods.SINCE','True',TM),
('list change not seen',M,' or have[1] < mined_goods.SINCE','',TM),
('not dropped',M,'drop.append(station.market_id)','pass',TM),
('not removed at the end',H,'mining.removed = _remove_missing(connection, seen, mining_markets.TABLE)','pass',TM),
('removed though cut short',H,'            report.stopped_at_time_limit = True','            _remove_missing(connection, seen, mining_markets.TABLE); report.stopped_at_time_limit = True',TM),
('an error here stops Haul',M,'        except psycopg.Error as error:\n            self.failed','        except ZeroDivisionError as error:\n            self.failed',TM),
('table not asked for',M,'SELECT to_regclass(%s) IS NOT NULL','SELECT %s IS NOT NULL',TM),
('no powers empties',M,'    if not systems:','    if False:',TM),
('a good missing',M,'    if len(goods) != len(mined_goods.MINED):','    if False:',TM),
('feed cleared by Haul alone',H,'        older.append(mining_markets.TABLE)','        pass',TM),
('last batch of a cut night lost',H,'                mining.keep(connection, batch)\n            report.stopped','            report.stopped',TM),
('migration default in rows',S,'ADD COLUMN IF NOT EXISTS wanted integer[],',"ADD COLUMN IF NOT EXISTS wanted integer[] DEFAULT '{}',",TM),
('migration checks the rows',S,'1 < ALL (demand))) NOT VALID','1 < ALL (demand)))',TM),
('demand 1 allowed in table',S,'CHECK (1 < ALL (demand))','CHECK (0 < ALL (demand))',TM),
('lists differ',L,"'samarium', 'bertrandite')","'samarium')",TM),
('demand 1 counts (feed)',L,'tonnes > NO_DEMAND and','tonnes >= NO_DEMAND and',TL),
('odd mined figure rejects all',L,'                odd = True','                raise',TL),
('odd figure read as none',L,'if mined and not odd else None','if mined else None',TL),
('moved demand no news',L,'known.wanted is not None and said.wanted is not None and _moved(known.wanted, said.wanted)','False',TL),
('columns not asked for',L,'if conn.execute(_COLUMNS_SQL).fetchone()[0]:','if True:',TL),
('columns asked each batch',L,'NO_COLUMNS_SECONDS = 60.0','NO_COLUMNS_SECONDS = 0.0',TL),
('wanted not written over',L,', wanted = EXCLUDED.wanted','',TL),
('feed: partial list',L,'mined if len(mined) == len(MINED) else None','mined',TL),
('fortified 30',A,'"Fortified": 20.0','"Fortified": 30.0',TP),
('stronghold 20',A,'"Stronghold": 30.0','"Stronghold": 20.0',TP),
('exploited reaches',A,'"Stronghold": 30.0}','"Stronghold": 30.0, "Exploited": 20.0}',TP),
('weaken own',A,'state.controlling_power <> $5','(state.controlling_power <> $5 OR true)',TP),
('free of anybody',A,' AND working.power_name = $5','',TP),
('feed never counts',A,"f.market_at > coalesce(m.market_updated_at, (","f.market_at > coalesce('infinity'::timestamptz, (",TP),
('both readings',A,'f.wanted IS NOT NULL AND f.market_at > m.market_updated_at','false',TP),
('silent feed row hides the file',A,'f.wanted IS NOT NULL AND f.market_at','f.market_at',TP),
('unknown pad for large',A,'($3::boolean AND market','($3::boolean IS NOT NULL AND market',TP),
('small pad will do',A,'market.largest_pad = ANY($2::text[])','(market.largest_pad = ANY($2::text[]) OR true)',TP),
('hold does not count',A,'least(good.wants, $4::integer)','least(good.wants, 1 + 0 * $4::integer)',TP),
('how does not count',A,'WHERE good.number = ANY($7::bigint[])','WHERE good.number = ANY($7::bigint[]) OR true',TP),
('old before fresh',A,'ORDER BY apart, old, worth DESC, market_id','ORDER BY apart, worth DESC, market_id',TP),
('settlement as good',A,"coalesce(market.station_type ILIKE '%settlement%', false)",'false',TP),
('belts too',A,"ring.kind = 'RING' AND",'',TP),
('gone rings too',A," AND ring.lifecycle_state = 'ACTIVE'",'',TP),
('more not said',A,'answer.more |= len(places) > HELD_SHOWN or len(to_take) > FREE_SHOWN','pass',TP),
('system cut not said',A,'answer.more = len(systems) > SYSTEMS_MAX','answer.more = False',TP),
('buyers cut not said',A,'answer.more |= buyers > most','pass',TP),
('no hotspot order',A,'-_wanted_here(ring, ports), not ring.hotspots, far is None','far is None',TP),
('ready not asked',A,'    if not await connection.fetchval(READY_SQL):','    if False:',TP),
('mines only in reach',A,'reach + max(REACH_OF.values())','float(reach)',TP),
('no sign-in',R,'if await get_request_user(request) is None:','if False:',TP),
('time not limited',A,'asyncio.timeout(SECONDS)','asyncio.timeout(60)',TP),
('no near materialised/index: seq scan',S,'CREATE INDEX IF NOT EXISTS mining_market_system_idx ON v3_state.mining_market (system_id64);\nCOMMENT ON INDEX v3_state.mining_market_system_idx IS \'Use: who buys mined goods in the systems in reach.\';','',TP),
('mines: whole table',A,' CROSS JOIN LATERAL (SELECT * FROM v3_state.system_state one WHERE one.system_id64 = own.system_id64 LIMIT 1) state','  JOIN v3_state.system_state state ON state.system_id64 = own.system_id64',TP),
('rings of all',A,'look_in = sorted({*held_ports, *mines[:MINES_LOOKED]})','look_in = sorted({*about, *mines[:MINES_LOOKED]})',TP),
]
bad=0
for name,path,a,b,test in B:
    if ONLY and name not in ('older replaces newer','last batch of a cut night lost','columns asked each batch','weaken own','unknown pad for large','small pad will do','mines: whole table'): continue
    s=open(path).read()
    if s.count(a)<1: print('NOT THERE',name); bad+=1; continue
    if '--check' in sys.argv: continue
    open(path,'w').write(s.replace(a,b))
    try: r=subprocess.run([sys.executable,'-m','pytest','-q','-x','-p','no:cacheprovider','--tb=no',test],capture_output=True,text=True)
    finally: open(path,'w').write(s)
    red=r.returncode==1
    why=[l for l in r.stdout.splitlines() if l.startswith(('FAILED','ERROR'))][:1]
    print('RED  ' if red else 'GREEN',name,'|',(why or [r.stdout[-200:]])[0][:170],flush=True); bad+=not red
print('not caught:',bad)
