"""After ED-Finder was away: how long the plugin waits, and what ends that (edfinder_wiring.py's
``_heard``, and each part's ``site_is_back``). And what of it could stop EDMC's window.

What must hold: no wait of its own is longer than two minutes, but for a search; when ED-Finder
answers one part again all of them ask, and saving the settings does the same; one address that
fails by itself makes the others ask no more often; and EDMC is never made to wait for a look
through all programs of the PC.
"""
from __future__ import annotations

import gc
import sys
import threading
import time
import types

import pytest

from tests.test_edmc_plugin import MY_FID, plugin, samples
from tests.test_plugin_newer import edmc  # noqa: F401 - a fixture
from tests.test_plugin_route import Pilot
from tests.test_plugin_tracker import Clock, hauler, site  # noqa: F401 - fixtures

wiring, over = plugin.wiring, plugin.over_game
AT = "https://ed-finder.test/api/v1/plugin/"


@pytest.fixture
def connection(monkeypatch):
    """``connection(address, answer)`` is one question: a status, or what the connection raises."""
    clock, told = Clock(1000.0), []
    parts = {name: types.SimpleNamespace(site_is_back=lambda name=name: told.append(name))
             for name in ("_sender", "_target", "_tracker", "_route")}
    for name, value in {**parts, "_silent": set(), "_back_at": float("-inf"), "_asked_until": float("-inf")}.items():
        monkeypatch.setattr(wiring, name, value)
    monkeypatch.setattr(wiring, "time", types.SimpleNamespace(monotonic=clock))

    def ask(address, answer, **headers):
        def post(*_, **__):
            if isinstance(answer, Exception):
                raise answer
            return types.SimpleNamespace(status_code=answer, headers=headers, json=dict)
        try:
            return wiring._answer(types.SimpleNamespace(post=post), AT + address, {}, "edfp_key")
        except OSError:
            return None
    ask.told, ask.clock = told, clock
    return ask


def test_the_first_answer_after_it_was_away_wakes_every_part(connection):
    for address, answer in (("events", OSError("no way")), ("route", 530), ("events", 502)):
        connection(address, answer)
    assert connection.told == []
    connection("route", 200)
    assert connection.told == ["_sender", "_target", "_tracker", "_route"]
    connection("events", 200)
    assert len(connection.told) == 4


def test_one_address_that_fails_or_asks_for_time_is_not_a_site_that_was_away(connection):
    for _ in range(5):
        connection("tracker", 500)
        connection("events", 200)
        connection("targets", 503, **{"Retry-After": "300"})
        connection("route", 429)
        connection("route", 200)
    assert connection.told == []
    connection.clock.now += 300
    # Two that fail while others answer: not at every answer.
    for _ in range(10):
        connection("tracker", 504)
        connection("targets", OSError("too slow"))
        connection("route", 200)
        connection.clock.now += 5
    assert len(connection.told) == 4
    connection("tracker", 504)
    connection("targets", 504)
    connection.clock.now += wiring.BACK_EVERY_SECONDS
    connection("route", 401)
    assert len(connection.told) == 8


def test_a_time_that_the_site_asked_for_is_not_cut_short(connection):
    connection("route", OSError("no way"))
    connection("tracker", 530)
    connection("events", 503, **{"Retry-After": "90"})
    connection.clock.now += 89
    connection("route", 200)
    assert connection.told == []
    # After it the first good answer wakes them all the same.
    connection.clock.now += 1
    connection("route", 200)
    assert len(connection.told) == 4


@pytest.mark.parametrize("word", ["site_is_back", "settings_changed"])
def test_what_waits_goes_at_once_when_it_is_back_or_the_settings_are_saved(monkeypatch, word):
    """On its own thread: the wait was a sleep that nothing ended, up to five minutes."""
    monkeypatch.setattr(plugin, "RETRY_SECONDS", (60,))
    tried, away = threading.Semaphore(0), [True]

    def post(*_):
        tried.release()
        return 530 if away[0] else 200
    out = plugin.Sender(post, lambda: ("edfp_key", "https://ed-finder.test/"), lambda text: None)
    out.add(MY_FID, samples()[0], None)
    out.start()
    try:
        out.wake.set()
        assert tried.acquire(timeout=5) and not tried.acquire(timeout=0.3)
        away[0] = False
        getattr(out, word)()
        assert tried.acquire(timeout=5)
        out.wake.set()
        for _ in range(100):
            if not out.items:
                break
            time.sleep(0.02)
        assert not out.items and out.failures == 0
    finally:
        out.stop()
        out.thread.join(5)
    assert not out.thread.is_alive()


def test_the_stops_and_the_trackers_figures_are_asked_for_at_once(hauler):  # noqa: F811
    pilot = Pilot()
    pilot.site.answers = [530, 530, 530]
    assert [pilot.later(0), pilot.later(60), pilot.later(120)] == [60, 120, 120]
    pilot.route.site_is_back()
    pilot.site.send()
    pilot.later(0)
    assert pilot.lines()
    hauler.answers = [530, 530]
    hauler.tracker.choose(plugin.tracker.ALL)
    hauler.later(20)
    asked = len(hauler.asked)
    hauler.later(1)
    assert len(hauler.asked) == asked
    hauler.tracker.site_is_back()
    hauler.later(1)
    assert len(hauler.asked) == asked + 1
    # Nothing failed: nothing is asked for it.
    hauler.answers = []
    hauler.later(120)
    asked = len(hauler.asked)
    hauler.tracker.site_is_back()
    hauler.later(1)
    assert len(hauler.asked) == asked


def test_a_refused_key_stays_refused_until_the_settings_are_saved(hauler):  # noqa: F811
    pilot = Pilot()
    pilot.site.answers = [401]
    pilot.later(0)
    asked = len(pilot.site.asked)
    pilot.route.site_is_back()
    pilot.later(0)
    assert len(pilot.site.asked) == asked
    pilot.route.settings_changed()
    pilot.later(0)
    assert len(pilot.site.asked) == asked + 1


# -- what EDMC's window could wait for ----------------------------------------------------------


def test_the_programs_of_the_pc_are_looked_through_now_and_then_only_while_the_game_is_shut(monkeypatch):
    clock, looked, runs = Clock(1000.0), [], [False]
    monkeypatch.setitem(sys.modules, "monitor", types.SimpleNamespace(monitor=types.SimpleNamespace(
        game_running=lambda: looked.append(clock.now) or runs[0])))
    monkeypatch.setattr(over, "time", types.SimpleNamespace(monotonic=clock))
    monkeypatch.setattr(over, "_shut_at", float("-inf"))
    for _ in range(60):
        assert over.game_running() is False
        clock.now += 1
    assert len(looked) == 4
    runs[0] = True
    clock.now += over.LOOK_FOR_GAME_SECONDS
    assert over.game_running() and over.game_running()
    # And that it has ended is known at once.
    runs[0] = False
    assert over.game_running() is False


def test_the_tracker_looks_for_the_game_with_no_lock_held(hauler):  # noqa: F811
    held = []
    hauler.tracker.running = lambda: held.append(hauler.tracker.lock.locked()) or True
    hauler.tracker.choose(plugin.tracker.ALL)
    hauler.later(20)
    assert held == [False]


def test_a_word_about_the_planets_that_never_came_is_made_good_by_the_next_look(edmc, monkeypatch):  # noqa: F811
    life = plugin.Life(lambda: None)
    monkeypatch.setattr(wiring, "_life", life)
    life.told = True
    said = ["A 1: 3 life signals"]
    monkeypatch.setattr(life, "lines_now", lambda most=4: said)
    plugin._look_at_the_carriers()
    assert edmc.ui["planets"]["text"].replace("\u00a0", " ") == said[0] and life.told is False


def test_when_the_settings_close_their_old_variables_are_thrown_away_on_edmcs_own_thread(edmc, monkeypatch):  # noqa: F811
    page = []
    notebook = sys.modules["myNotebook"]
    frame = notebook.Frame
    monkeypatch.setattr(notebook, "Frame", lambda *args, **more: page.append(frame(*args, **more)) or page[-1])
    plugin.plugin_prefs(None, "Test Pilot", False)
    main = edmc.ui["frame"]
    waiting = len(main.waiting)
    page[0].bound["<Destroy>"](None)
    assert main.waiting[waiting:] == [gc.collect]
    # Not while EDMC closes: its window is going too.
    monkeypatch.setattr(plugin, "_config", lambda: types.SimpleNamespace(shutting_down=True))
    page[0].bound["<Destroy>"](None)
    assert len(main.waiting) == waiting + 1


def test_one_wait_is_never_longer_than_two_minutes_but_for_a_search():
    assert max(plugin.RETRY_SECONDS) == max(plugin.route.AGAIN_SECONDS) == max(plugin.tracker.ASK_AGAIN_SECONDS) == 120
