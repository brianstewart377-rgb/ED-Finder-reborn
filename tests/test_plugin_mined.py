"""Sending what was sold of what was mined (the plugin's edfinder_mined.py, with edfinder_mining.py, edfinder_sending.py and
edfinder_past.py).

What must hold: nothing of it is sent, or kept to be sent, without a tick in a box of its own, which is empty to begin with; then
each sale goes once it is summed up, with exactly what the box's words name and nothing else; what was sold before the tick
goes only with "Send past journals"; what was sold while EDMC was closed goes at its next start, and not all of it again; what
cannot be sent waits and holds up nothing else; of a sale whose merits are not known that is said and no figure is made up; and
what the plugin sends is what the site takes.

The lines are real (tests/fixtures/mining); what is changed in one is said at the test.
"""
from __future__ import annotations

import json
import os

import pytest

from edfinder_api import mining_sales
from edfinder_api.routers import plugin_mining as address
from tests.test_edmc_plugin import MY_FID, OTHER_FID, PLUGIN, Site, commander, loaded, plugin
from tests.test_plugin_mining import ARRIVED, DOCKED, FREE, NOW, PLEDGED, REFINED, RUN, SALES, THEM, US, Told, at, mining, system, transfer
from tests.test_plugin_mining_sales import FROM_DOCKING, GAVE, WITHOUT, at_sea, gained, played, sold

mined = plugin.having("MINED_ADDRESS")[0]
LEAVES = {"event": "Undocked", "StationName": "Example Port", "MarketID": 1}
LATER = NOW + 86_400


class Sending(Told):
    """A Mining, and a Sender that posts to ``site`` what it sums up."""

    def __init__(self, *answers, ticked=True, config=None, clock=None):
        super().__init__(config=config)
        self.site, self.told, self.time = Site(*answers), [], clock or [0.0]
        self.choice = plugin.MinedChoice(lambda: self.config)
        if ticked and not self.choice.on():
            self.tick()
        self.out = plugin.Sender(self.site.post, lambda: ("edfp_key", "https://ed-finder.test/"), self.told.append, clock=lambda: self.time[0])
        self.out.mining, self.out.mined = self.one, mined.MinedSales(self.choice)
        self.one.on_sales = self.out.mined.add

    def tick(self, since=NOW - 86_400):
        """As if the box had been ticked at that moment."""
        self.choice.choose(True)
        self.config.set(plugin.MINED_TAKEN_SETTING, json.dumps({"since": plugin.utc(since), "taken": {}}))

    def sent(self) -> "list[dict]":
        self.out.one_round()
        return [sale for url, body, _ in self.site.posted if url.endswith(mined.MINED_ADDRESS) for sale in body["sales"]]

    def sells(self, *lines):
        return self.say(DOCKED, *lines, LEAVES)


def real(**more) -> Sending:
    one = Sending(**more)
    at_sea(one, **{sale["Type"]: sale["Count"] for sale in SALES})
    return played(one, FROM_DOCKING).say(LEAVES)


# -- the box -------------------------------------------------------------------------------------


def test_with_the_box_as_it_is_to_begin_with_nothing_is_sent_and_nothing_waits():
    one = real(ticked=False)
    assert not one.choice.on() and one.sent() == [] and one.site.posted == [] and not one.out.mined.waiting
    # It is shown all the same, and learnt from: that is another box.
    assert one.one.visits and plugin.MINED_SETTING not in one.config.saved


def test_the_real_run_goes_with_what_the_box_names_and_nothing_else():
    one = real()
    sales = one.sent()
    (url, body, key), = one.site.posted
    assert (url, key, body["fid"], body["plugin_version"], set(body)) == (
        "https://ed-finder.test/api/v1/plugin/mining", "edfp_key", MY_FID, plugin.VERSION, {"fid", "plugin_version", "sales"})
    assert sales == [{
        "at": line["timestamp"], "good": line["Type"], "nth": 1, "tons": line["Count"], "credits": line["TotalSale"], "system": 1, "market": 1,
        "station": "Example Port", "docked_at": DOCKED["timestamp"], "came_from": "mined", "mined_in": 1, "merits": merits, "power": US,
        "rank": 12, "holder": US, "state": "Stronghold", "done_for": ARRIVED["PowerplayStateReinforcement"],
        "done_against": ARRIVED["PowerplayStateUndermining"], "progress": 0.4, "seen_at": sales[0]["seen_at"]} for line, merits in zip(SALES, GAVE, strict=True)]
    # Not the balance of merits, which stands in the same lines.
    assert str(PLEDGED["Merits"]) not in json.dumps(body) and not any(str(line.get("TotalMerits")) in json.dumps(body) for line in RUN if "TotalMerits" in line)
    assert one.told[-1].startswith("Sent ") and not one.out.mined.waiting


def test_the_address_and_every_sale_are_what_the_site_takes():
    sales = real().sent()
    assert mined.MINED_ADDRESS == address.router.prefix + "/mining" and mined.SALES_AT_ONCE == mining_sales.SALES_AT_ONCE
    assert set(sales[0]) == set(mining_sales.Sale.model_fields)
    assert address.PluginMiningSales(fid=MY_FID, plugin_version=plugin.VERSION, sales=sales).sales == sales
    rows = [mining_sales.row_of(sale) for sale in sales]
    assert [row[3:5] for row in rows] == [(line["Count"], line["TotalSale"]) for line in SALES]


def test_what_was_sold_before_the_tick_goes_only_with_send_past_journals(tmp_path):
    lines = [commander(MY_FID), loaded(MY_FID), PLEDGED, ARRIVED, *[{**REFINED, "Type": "$%s_name;" % sale["Type"]} for sale in SALES for _ in range(sale["Count"])], *FROM_DOCKING]
    lines = [{**line, "timestamp": max(line["timestamp"], PLEDGED["timestamp"])} for line in lines]
    path = tmp_path / "Journal.2026-03-02T120000.01.log"
    path.write_text("".join(json.dumps(line) + "\n" for line in [*lines, at(200, LEAVES)]), encoding="utf-8")
    one = Sending(ticked=False)
    one.now[0] = LATER
    os.utime(path, (LATER - 3600, LATER - 3600))
    one.tick(since=LATER)
    one.one.look_back([path])
    assert one.sent() == [] and len(one.one.visits) == 1
    visits, miners = list(one.one.visits), dict(one.one.each)
    one.config.set(mining.SALES_SETTING, "")
    told = []
    plugin.queue_past_journals(tmp_path, one.out, told.append)
    sales = one.sent()
    assert len(sales) == len(SALES) and [sale["merits"] for sale in sales] == GAVE and "Past mining sales queued: %d" % len(SALES) in told
    # What is known of now is not touched by reading the past.
    assert one.one.visits == visits and one.one.each == miners and one.config.get_str(mining.SALES_SETTING) == ""
    # Pressed again it all goes again: the site keeps each once.
    one.out.mined.known = {}
    plugin.queue_past_journals(tmp_path, one.out, told.append)
    assert len(one.sent()) == 2 * len(SALES)
    # And without the tick the same key sends none of it.
    one.choice.choose(False)
    plugin.queue_past_journals(tmp_path, one.out, told.append)
    assert len(one.sent()) == 2 * len(SALES)


def test_the_past_is_said_to_be_sent_once_these_are_too(tmp_path):
    one = real(ticked=True)
    one.sent()
    one.out.mined.known = {}
    one.out.past_begins()
    one.out.mined.add(MY_FID, [dict(sale) for sale in one.site.posted[0][1]["sales"]], past=True)
    one.out.past_is_read()
    one.out.past_is_sent()
    assert not any(line.startswith("Done") for line in one.told)
    one.site.answers = [(200, {"received": 7, "kept": 5, "refused": 0, "reasons": []})]
    one.out.one_round()
    assert one.told[-1] == "Done: 5 new lines sent"


def test_unticked_nothing_more_goes_not_even_what_waited_and_a_new_tick_begins_then():
    one = real()
    assert one.out.mined.waiting
    one.choice.choose(False)
    assert one.sent() == [] and not one.out.mined.waiting and not one.config.get_str(plugin.MINED_TAKEN_SETTING)
    one.choice.choose(True)
    assert json.loads(one.config.get_str(plugin.MINED_TAKEN_SETTING))["since"] >= plugin.utc(mined.time.time() - 60)
    assert one.sent() == []
    # Saving the settings again with it ticked moves nothing.
    kept = one.config.get_str(plugin.MINED_TAKEN_SETTING)
    one.choice.choose(True)
    assert one.config.get_str(plugin.MINED_TAKEN_SETTING) == kept


def test_what_was_ticked_and_cannot_be_read_sends_nothing_from_before():
    for broken in ("", "no", "[]", '{"since": 5, "taken": {}}', '{"since": "2026-01-01T00:00:00Z"}'):
        one = Sending()
        one.config.set(plugin.MINED_TAKEN_SETTING, broken)
        at_sea(one, platinum=10)
        assert one.sells(sold(), gained(781)).sent() == [], broken


# -- once, and after a start ----------------------------------------------------------------------


def test_after_a_start_of_edmc_only_what_is_new_goes():
    one = real()
    one.sent()
    again = Sending(config=one.config)
    at_sea(again, **{sale["Type"]: sale["Count"] for sale in SALES})
    played(again, FROM_DOCKING).say(LEAVES)
    # Nothing, not even the last one: who deleted it on the site would have it back.
    assert len(again.one.visits) == 1 and again.sent() == [] and not again.out.mined.waiting
    # A later one goes.
    again.say(ARRIVED, *({"event": "MiningRefined", "Type": "$platinum_name;", "Type_Localised": "Platinum"} for _ in range(10)))
    assert [sale["good"] for sale in again.sells(sold(), gained(781)).sent()] == ["platinum"]
    # Another commander's are not held back by it.
    other = Sending(config=one.config)
    other.now[0] = NOW - 100
    other.say(commander(OTHER_FID), loaded(OTHER_FID), ARRIVED, PLEDGED, fid=OTHER_FID)
    other.say(*({"event": "MiningRefined", "Type": "$platinum_name;", "Type_Localised": "Platinum"} for _ in range(10)), DOCKED, sold(), gained(781), LEAVES, fid=OTHER_FID)
    assert [(body["fid"], len(body["sales"])) for _, body, _ in (other.sent(), other.site.posted)[1]] == [(OTHER_FID, 1)]


def test_what_went_this_evening_goes_again_only_with_send_past_journals():
    """Who deleted their runs on the site has them back with that key, as the page says, and with nothing else."""
    one = real()
    sales = one.sent()
    one.out.mined.add(MY_FID, sales)
    assert one.sent() == sales
    one.out.mined.add(MY_FID, sales, past=True)
    assert one.sent() == [*sales, *sales]


def test_of_two_sold_in_one_second_the_one_that_has_not_gone_goes_after_a_start():
    sale = real().sent()[0]
    two = [{**sale, "at": plugin.utc(NOW), "nth": nth} for nth in (1, 2)]
    one = Sending()
    one.out.mined.add(MY_FID, two)
    one.out.mined.done_with(MY_FID, {(MY_FID, two[0]["at"], two[0]["good"], 1): two[0]}, taken=True)
    again = Sending(config=one.config)
    again.out.mined.add(MY_FID, two)
    assert again.sent() == two, "the site keeps the first one once"
    last = Sending(config=one.config)
    last.out.mined.add(MY_FID, two)
    assert last.sent() == []


def test_what_went_before_an_older_one_did_is_not_sent_again_after_a_start():
    """The newest is on its way as "Send past journals" puts the older ones there."""
    sale = real().sent()[0]
    old, new = ({**sale, "at": plugin.utc(at_)} for at_ in (NOW - 90 * 86_400, NOW))
    one = Sending()
    one.out.mined.add(MY_FID, [new])
    fid, batch = one.out.mined.batch()
    one.out.mined.add(MY_FID, [old], past=True)
    one.out.mined.done_with(fid, batch, taken=True)
    assert one.sent() == [old]
    again = Sending(config=one.config)
    again.out.mined.add(MY_FID, [new])
    assert again.sent() == []


def test_it_goes_while_docked_once_no_more_is_sold_and_again_only_where_more_is_known():
    one = Sending()
    at_sea(one, platinum=30)
    # No line of merits for the first at once: none came, as far as is known.
    one.say(DOCKED, sold())
    one.now[0] += 13
    one.one.look()
    assert [sale["merits"] for sale in one.sent()] == [0]
    one.one.look()
    assert len(one.sent()) == 1
    one.say(sold(), gained(781))
    one.now[0] += 13
    one.one.look()
    assert [(sale["nth"], sale["merits"]) for sale in one.sent()[1:]] == [(1, 781)], "the first one is as it was"


def test_two_of_one_good_in_one_second_are_two_and_a_file_read_again_makes_no_third():
    one = Sending()
    at_sea(one, platinum=30)
    now = one.now[0] + 1 - NOW
    lines = [at(now, DOCKED), at(now + 5, sold(tons=1)), at(now + 5, sold(tons=1)), at(now + 5, sold("gold", tons=1)), at(now + 6, sold(tons=1))]
    for line in lines:
        one.one.line(MY_FID, line)
    miner = one.one.each[MY_FID]
    assert [(sale.good, sale.nth) for sale in miner.run.sales] == [("platinum", 1), ("platinum", 2), ("platinum", 1)]
    for line in lines:
        one.one.line(MY_FID, line)
    one.now[0] += 20
    one.say(LEAVES)
    assert {(sale["at"], sale["good"], sale["nth"]) for sale in one.sent()} == {
        (plugin.utc(NOW + now + 5), "platinum", 1), (plugin.utc(NOW + now + 5), "platinum", 2), (plugin.utc(NOW + now + 6), "platinum", 1)}


# -- what is said of a sale ------------------------------------------------------------------------


def test_the_real_sale_that_gave_none_says_none():
    one = at_sea(Sending(), **{line["Type"]: line["Count"] for line in WITHOUT if line["event"] == "MarketSell"}).say(DOCKED)
    sales = played(one, WITHOUT).say(LEAVES).sent()
    assert [(sale["good"], sale["tons"], sale["merits"]) for sale in sales if not sale["merits"]] == [("platinum", 2, 0)]


def test_where_it_is_not_known_whether_merits_were_for_a_sale_no_figure_is_made_up():
    one = at_sea(Sending(), platinum=10)
    assert [sale["merits"] for sale in one.sells(sold(), gained(50_000)).sent()] == [None]


@pytest.mark.parametrize("before, came_from, mined_in", [
    ([], "mined", 1),
    ([system(2, "Achenar", 30.0), system()], "mined", 1),
    ([DOCKED, transfer("tocarrier", 10), transfer("toship", 10), {"event": "Undocked"}], "carrier", None),
    ([{"event": "ShipyardSwap"}], "other-ship", None),
    ([{"event": "EjectCargo", "Type": "platinum", "Count": 10}, {"event": "CollectCargo", "Type": "platinum"}], "not-known", None),
    ([{"event": "MarketBuy", "Type": "platinum", "Count": 1}], "mixed", None)])
def test_where_it_was_mined_or_why_that_is_not_known(before, came_from, mined_in):
    one = at_sea(Sending(), platinum=10)
    (sale,) = one.say(*before).sells(sold(tons=1)).sent()
    assert (sale["came_from"], sale["mined_in"]) == (came_from, mined_in)
    mining_sales.row_of(sale)


def test_a_free_system_and_another_powers_say_how_they_stand():
    for power, said in ((FREE, (None, "Unoccupied", None, None)), ({"ControllingPower": THEM}, (THEM, "Stronghold", 30_000, 30_000))):
        (sale,) = at_sea(Sending(), platinum=10).say(system(2, "Achenar", 5.0, **power)).sells(sold()).sent()
        assert (sale["holder"], sale["state"], sale["done_for"], sale["done_against"]) == said and (sale["system"], sale["mined_in"]) == (2, 1)
        mining_sales.row_of(sale)


@pytest.mark.parametrize("lines", [
    # Not pledged; what was bought; goods they never mined; at a carrier.
    [{"event": "PowerplayLeave", "Power": US}, DOCKED, sold(), LEAVES], [DOCKED, sold(paid=900), LEAVES], [DOCKED, sold("gold"), LEAVES],
    [{**DOCKED, "StationType": "FleetCarrier"}, sold(), LEAVES]])
def test_any_other_sale_is_nobodys_business(lines):
    assert at_sea(Sending(), platinum=10).say(*lines).sent() == []


def test_the_rank_is_the_last_that_the_game_said():
    one = at_sea(Sending(), platinum=10)
    (sale,) = one.say({"event": "PowerplayRank", "Power": US, "Rank": 34}).sells(sold()).sent()
    assert sale["rank"] == 34
    one = at_sea(Sending(), platinum=10).say({"event": "PowerplayJoin", "Power": THEM})
    (sale,) = one.sells(sold()).sent()
    assert (sale["power"], sale["rank"]) == (THEM, None)


def test_what_was_sold_under_the_old_rules_of_the_powers_is_left_out():
    one = Sending()
    one.tick(since=0)
    at_sea(one, platinum=10).sells(sold())
    (run,) = [mining.as_sent(run) for run in [_run(one)]]
    assert run and not mining.as_sent(_run(one, at=mining.POWERPLAY_ANEW - 1))


def _run(one, **more):
    made = mining.Run(more.get("at", NOW), one.one.each[MY_FID].here, mining.Berth(False, 1, True, "Example Port", NOW), US, 1)
    made.sales.append(mining.Sale(made.at, "Platinum", 1, 200_000, True, False, "platinum", 1, (1,)))
    return made


# -- when it cannot be sent -----------------------------------------------------------------------


@pytest.mark.parametrize("answer, said, wait", [
    (OSError("no network"), "ED-Finder can't be reached; will try again", 5),
    (503, "ED-Finder cannot take your mining sales now; will try again", 5),
    ((503, 40), "ED-Finder cannot take your mining sales now; will try again", 40),
    (404, "This ED-Finder cannot take your mining sales yet", plugin.NO_SUCH_ADDRESS_SECONDS)])
def test_what_cannot_be_sent_waits_and_goes_later(answer, said, wait):
    one = real(clock=[1_000.0])
    one.site.answers = [answer]
    one.out.one_round()
    assert one.told == [said] and len(one.out.mined.waiting) == len(SALES) and one.out.stuck() == len(SALES)
    one.time[0] = 1_000 + wait - 1
    one.out.one_round()
    assert len(one.site.posted) == 1
    one.time[0] = 1_000 + wait
    one.out.one_round()
    assert len(one.site.posted) == 2 and not one.out.mined.waiting and one.out.stuck() == 0
    # The same failure a second time is not said again; once the site is back nothing waits on.
    one.site.answers = [500, 500]
    one.out.mined.known = {}
    one.out.mined.add(MY_FID, one.site.posted[0][1]["sales"], past=True)
    one.out.one_round()
    before = list(one.told)
    one.time[0] += 5
    one.out.one_round()
    assert one.told == before and one.out.mined.failures == 2
    one.out.site_is_back()
    one.out.one_round()
    assert not one.out.mined.waiting


def test_a_key_that_is_not_taken_stops_all_and_what_waits_stays():
    one = real()
    one.site.answers = [401]
    one.out.one_round()
    assert one.out.key_refused and len(one.out.mined.waiting) == len(SALES)
    one.out.settings_changed()
    one.out.one_round()
    assert not one.out.mined.waiting


def test_of_a_commander_who_is_not_linked_they_are_not_taken_for_sent():
    one = real()
    one.site.answers = [403]
    one.out.one_round()
    assert one.told == ["This commander is not linked to your ED-Finder account"] and not one.out.mined.waiting
    assert json.loads(one.config.get_str(plugin.MINED_TAKEN_SETTING))["taken"] == {}


@pytest.mark.parametrize("answer, said", [(422, "ED-Finder refused some mining sales (422)"), ((200, {"kept": 6, "refused": 1, "reasons": ["one"]}), "1 line refused")])
def test_what_the_site_refuses_is_said_and_not_sent_for_ever(answer, said):
    one = real()
    one.site.answers = [answer]
    one.out.one_round()
    one.out.one_round()
    assert said in one.told[-1] and len(one.site.posted) == 1 and not one.out.mined.waiting


def test_many_go_in_parts_the_oldest_first_and_only_what_has_gone_is_taken_for_sent():
    one = Sending()
    sale = real().sent()[0]
    many = [{**sale, "at": plugin.utc(NOW + number)} for number in range(mined.SALES_AT_ONCE + 5)]
    one.out.mined.add(MY_FID, reversed(many))
    assert one.sent() == many[:mined.SALES_AT_ONCE]
    assert json.loads(one.config.get_str(plugin.MINED_TAKEN_SETTING))["taken"] == {MY_FID: many[mined.SALES_AT_ONCE - 1]["at"]}
    assert one.sent() == many and [len(body["sales"]) for _, body, _ in one.site.posted] == [mined.SALES_AT_ONCE, 5]


def test_what_more_is_known_of_a_sale_that_has_gone_goes_after_it_and_two_commanders_go_apart():
    one = real()
    first = one.sent()[0]
    one.out.mined.add(MY_FID, [first, {**first, "merits": 999}])
    one.out.mined.add(OTHER_FID, [first])
    one.sent()
    one.sent()
    assert [(body["fid"], [sale["merits"] for sale in body["sales"]]) for _, body, _ in one.site.posted[1:]] == [(MY_FID, [999]), (OTHER_FID, [first["merits"]])]


def test_what_became_known_while_a_batch_was_on_its_way_goes_after_it():
    one = real()
    post = one.site.post

    def meanwhile(url, body, key):
        if len(one.site.posted) == 0:
            one.out.mined.add(MY_FID, [{**body["sales"][0], "merits": 999}])
        return post(url, body, key)
    one.out.post = meanwhile
    one.out.one_round()
    assert [sale["merits"] for sale in one.out.mined.waiting.values()] == [999]
    # Nothing from its second on counts as taken until it is gone too.
    assert json.loads(one.config.get_str(plugin.MINED_TAKEN_SETTING))["taken"] == {MY_FID: plugin.utc(mining.seconds_of(SALES[0]["timestamp"]) - 1)}


# -- the words -------------------------------------------------------------------------------------


def test_the_box_the_guide_and_the_page_name_all_that_is_sent():
    guide = " ".join((PLUGIN.parent / "README.md").read_text(encoding="utf-8").split())
    part = guide[guide.index("## Send your mining sales"):guide.index("## Your carrier's bank")]
    for words in (plugin.SEND_MINED_MEANS, part):
        for said in ("when you arrived in the system", "docked and", "the good, the tons and the credits", "the station and its system", "the system you mined it in", "why that is not known",
                     "the merits it gave", "your rank in it", "how the system stood when you arrived", "who holds it, how strongly, how far it is to its next level", "done for it and against it", "Only you can see",
                     "up to 14 days later", "before you ticked", "Send past journals", "untick", "until you delete it on the Mining page", "Your credits, your merits in all"):
            assert said in words, said
    assert (plugin.SEND_MINED, plugin.SEND_MINED_MEANS) in plugin.in_full() and "**%s**" % plugin.SEND_MINED in part
    page = (PLUGIN.parents[2] / "web/src/lib/components/plugin-sent.ts").read_text(encoding="utf-8")
    assert "name: '%s'" % plugin.SEND_MINED in page
    assert "when you arrived in the system, docked and sold, the good, the tons and the credits" in page
    assert "who holds it, how strongly, how far it is to its next level, and what was done for it and against it that week" in page
