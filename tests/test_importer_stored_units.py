"""The nightly importer turns a body's figures in Spansh's galaxy file into the units the database keeps:
a star's radius from the Sun's into kilometres, gravity from metres a second squared into g, an orbit's
size from AU into kilometres. (The pressure's own story is in test_atmosphere_and_pressure.py.)"""
import pytest

from tests.helpers.spansh_records import SOURCE, body_rows, star, system
from v3_spansh.adapter import SpanshAdapter
from v3_spansh.contracts import KM_PER_AU, KM_PER_SOLAR_RADIUS


def test_the_importer_turns_a_bodys_figures_into_the_stored_units():
    record = system(
        star(10, spectralClass="G2", luminosity="V", solarRadius=2, solarMasses=1.2,
             absoluteMagnitude=4.1, surfaceTemperature=5800, distanceToArrival=0),
        {"id64": 20, "bodyId": 2, "name": "Test planet", "type": "Planet", "subType": "Rocky body",
         "radius": 6000, "earthMasses": 0.8, "gravity": 9.80665, "gravityUnit": "m/s2",
         "surfacePressure": 202650, "surfaceTemperature": 300, "semiMajorAxis": 2,
         "orbitalPeriod": 400, "rotationalPeriod": 1.1, "orbitalEccentricity": 0.1,
         "parents": [{"Star": 10}], "solidComposition": {"Ice": 10, "Rock": 90}},
    )
    actual = body_rows(SpanshAdapter(**SOURCE).adapt_system(record))
    assert actual[0]["radius_km"] == 2 * KM_PER_SOLAR_RADIUS
    assert actual[1]["radius_km"] == 6000
    assert actual[1]["surface_gravity_g"] == pytest.approx(1)
    assert actual[1]["surface_pressure_atm"] == 2
    assert actual[1]["semi_major_axis_km"] == 2 * KM_PER_AU
    assert actual[1]["direct_parent_body_pk"] == 10
