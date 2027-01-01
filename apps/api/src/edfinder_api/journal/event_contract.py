"""V3 journal event contract: the frozen 31-event allowlist and payload strips.

This server-side contract is authoritative. The web app's journal reader keeps
a matching client-side allowlist (SUPPORTED_JOURNAL_EVENTS and EVENT_PAYLOAD_FIELDS in
``packages/planner-core/src/journal/journalParser.ts``).
The client parser strips events before they cross the network; the server
re-strips the same fields as defense-in-depth. ``GameVersion`` and
``GameBuild`` are additionally allowlisted on every event because the V3
client parser attaches them from the rolling Fileheader/LoadGame state.
"""

from __future__ import annotations

# The reader that keeps every field listed below: JOURNAL_PARSER_VERSION in
# journalParser.ts, and the two must be the same. Raise both whenever a field
# is added. A file the site holds from any other reader then counts as one
# worth sending again (journal/send_again.py), until it has been.
#
# Not raised for ``Statistics`` (December 2026): only the newest of those lines says
# anything (exobiology/my_samples.py), and the next journal a member sends has one. It
# was no reason to ask every member for all their files again.
JOURNAL_READER = 'journal-import-worker-v4'

# The same fields as read by ED-Finder's EDMC plugin (EXPLORATION_READER in
# apps/edmc-plugin/EDFinder/edfinder_journal.py): raise it with the one above, and also
# whenever the plugin sends one more kind of line. It has a name of its own
# because it reads fewer kinds: only EXPLORATION_KINDS, which is what the owner
# agreed the plugin may send, and only for members who tick the box. A file read
# by the plugin alone still gains from an upload.
EXPLORATION_READER = 'edmc-plugin-exploration-v8'
# The plugin's readers that keep today's fields. v4 (plugin 0.6.0) and v5 (0.7.0)
# kept the same ones and only left kinds out, deaths and codex entries, which the
# plugin adds by itself or with "Send past journals": their files are no reason to
# ask a member to upload (journal/send_again.py). Nor are those of v6 (0.8.0 to 0.24.0),
# which left out the game's count of samples sold: the next start of the game writes it
# again. Nor those of v7 (0.25.0 to 0.25.4), which left out that a jump was boosted: only the
# jumps of the last 30 days are asked that (exobiology/jump_range.py), and the page's upload
# does not say it either. When another field is added, only the new reader belongs here.
EXPLORATION_READERS_TODAY: frozenset[str] = frozenset({
    'edmc-plugin-exploration-v4', 'edmc-plugin-exploration-v5', 'edmc-plugin-exploration-v6',
    'edmc-plugin-exploration-v7', EXPLORATION_READER})
STATISTICS = 'Statistics'
# What is kept of it. The game writes each inside a part of the line (``Exobiology``,
# ``Bank_Account``); whoever sends the line sends these three alone, side by side.
STATISTICS_FIELDS = ('Organic_Data', 'Organic_Data_Profits', 'Insurance_Claims')
EXPLORATION_KINDS: frozenset[str] = frozenset({
    # Jumps.
    'FSDJump', 'CarrierJump',
    # Scans.
    'FSSDiscoveryScan', 'FSSAllBodiesFound', 'FSSBodySignals', 'Scan',
    # Mapping.
    'SAAScanComplete', 'SAASignalsFound',
    # Entries in the game's codex: what was found and where. Not what they paid.
    'CodexEntry',
    # Samples, and the sales of scans and samples.
    'ScanOrganic', 'SellOrganicData', 'SellExplorationData', 'MultiSellExplorationData',
    # Deaths, and how the commander came back: what is not sold is lost with
    # them. The plugin sends that it happened, and never who did it or the cost.
    'Died', 'Resurrect',
    # Three numbers of the line the game writes at each start: how many samples the
    # commander has ever sold, what those paid, and how many ships they have lost.
    # They say what was sold or lost on a PC that sends nothing. Nothing else of that
    # line is sent or kept: it also holds their money, fines and crimes.
    STATISTICS,
})

JOURNAL_EVENT_ALLOWLIST: frozenset[str] = frozenset({
    'ApproachBody', 'CarrierJump', 'CodexEntry', 'Commander', 'Died',
    'Disembark', 'Docked', 'Embark', 'Fileheader', 'FSDJump', 'FSDTarget',
    'FSSAllBodiesFound', 'FSSBodySignals', 'FSSDiscoveryScan', 'LeaveBody',
    'Liftoff', 'LoadGame', 'Location', 'MultiSellExplorationData',
    'NavRoute', 'NavRouteClear', 'Resurrect', 'SAAScanComplete',
    'SAASignalsFound', 'Scan', 'ScanOrganic', 'Screenshot',
    'SellExplorationData', 'SellOrganicData', 'Statistics', 'Touchdown',
})

# Per-event allowed payload fields — verbatim mirror of the client parser's
# EVENT_PAYLOAD_FIELDS (journalParser.ts), plus the V3-attached game
# identity fields. Field names are journal-verbatim (e.g. lowercase
# Fileheader 'gameversion'/'build' are parser fields, not the attached ones).
_PARSER_PAYLOAD_FIELDS: dict[str, tuple[str, ...]] = {
    'ApproachBody': ('StarSystem', 'SystemAddress', 'Body', 'BodyID', 'BodyName'),
    'CarrierJump': (
        'StarSystem', 'SystemAddress', 'StarPos', 'Body', 'BodyID', 'BodyType',
        'Docked', 'StationName', 'MarketID',
    ),
    'CodexEntry': (
        'EntryID', 'Name', 'Name_Localised', 'SubCategory',
        'SubCategory_Localised', 'Category', 'Category_Localised', 'Region',
        'System', 'SystemName', 'StarSystem', 'SystemAddress', 'BodyID',
        'NearestDestination', 'NearestDestination_Localised', 'Latitude',
        'Longitude', 'Traits', 'IsNewEntry',
    ),
    'Commander': ('Name', 'FID'),
    'Died': ('KillerName', 'KillerShip', 'KillerRank', 'Killers'),
    'Disembark': (
        'SRV', 'Taxi', 'Multicrew', 'StarSystem', 'SystemAddress', 'Body',
        'BodyID', 'BodyName', 'OnStation', 'OnPlanet',
    ),
    'Docked': (
        'StarSystem', 'SystemAddress', 'StationName', 'StationType',
        'MarketID', 'DistFromStarLS', 'StationGovernment', 'StationAllegiance',
        'StationServices', 'StationEconomies', 'Taxi', 'Multicrew',
    ),
    'Embark': (
        'SRV', 'Taxi', 'Multicrew', 'StarSystem', 'SystemAddress', 'Body',
        'BodyID', 'BodyName', 'OnStation', 'OnPlanet',
    ),
    'Fileheader': ('part', 'language', 'Odyssey', 'gameversion', 'build'),
    'FSDJump': (
        'StarSystem', 'SystemAddress', 'StarPos', 'StarClass', 'JumpDist',
        'FuelUsed', 'FuelLevel',
    ),
    'FSDTarget': ('Name', 'SystemAddress', 'StarClass', 'RemainingJumpsInRoute'),
    'FSSAllBodiesFound': ('StarSystem', 'SystemAddress', 'Count'),
    'FSSBodySignals': ('StarSystem', 'SystemAddress', 'BodyName', 'BodyID', 'Signals'),
    'FSSDiscoveryScan': (
        'StarSystem', 'SystemAddress', 'Progress', 'BodyCount', 'NonBodyCount',
    ),
    'LeaveBody': ('StarSystem', 'SystemAddress', 'Body', 'BodyID', 'BodyName'),
    'Liftoff': (
        'StarSystem', 'SystemAddress', 'Body', 'BodyID', 'BodyName', 'Latitude',
        'Longitude', 'PlayerControlled', 'NearestDestination',
        'NearestDestination_Localised',
    ),
    'LoadGame': (
        'Commander', 'FID', 'Horizons', 'Odyssey', 'Ship', 'Ship_Localised',
        'ShipID', 'ShipName', 'ShipIdent', 'FuelLevel', 'FuelCapacity',
        'GameMode', 'Group', 'Credits', 'Loan',
    ),
    'Location': (
        'StarSystem', 'SystemAddress', 'StarPos', 'Body', 'BodyID', 'BodyType',
        'Docked', 'StationName', 'StationType', 'MarketID', 'Latitude',
        'Longitude',
    ),
    'MultiSellExplorationData': ('Discovered', 'BaseValue', 'Bonus', 'TotalEarnings'),
    'NavRoute': ('Route',),
    'NavRouteClear': (),
    'Resurrect': ('Option', 'Cost', 'Bankrupt'),
    'SAAScanComplete': (
        'StarSystem', 'SystemName', 'SystemAddress', 'BodyName', 'BodyID',
        'ProbesUsed', 'EfficiencyTarget',
    ),
    'SAASignalsFound': ('StarSystem', 'SystemAddress', 'BodyName', 'BodyID', 'Signals', 'Genuses'),
    'Scan': (
        'ScanType', 'StarSystem', 'SystemAddress', 'BodyName', 'BodyID',
        'DistanceFromArrivalLS', 'StarType', 'Subclass', 'StellarMass',
        'Radius', 'AbsoluteMagnitude', 'Age_MY', 'SurfaceTemperature',
        'Luminosity', 'SemiMajorAxis', 'Eccentricity', 'OrbitalInclination',
        'Periapsis', 'OrbitalPeriod', 'RotationPeriod', 'AxialTilt', 'Rings',
        'Parents', 'PlanetClass', 'Atmosphere', 'AtmosphereType',
        'AtmosphereComposition', 'Volcanism', 'MassEM', 'SurfaceGravity',
        'SurfacePressure', 'Landable', 'Materials', 'Composition',
        'ReserveLevel', 'TerraformState', 'WasDiscovered', 'WasMapped',
        # Missing from older lines, and then not known: never read as "no".
        'WasFootfalled', 'TidalLock',
    ),
    'ScanOrganic': (
        'ScanType', 'Genus', 'Genus_Localised', 'Species', 'Species_Localised',
        'Variant', 'Variant_Localised', 'StarSystem', 'SystemName',
        'SystemAddress', 'Body', 'BodyID', 'BodyName', 'WasLogged',
    ),
    'Screenshot': (
        'Filename', 'Width', 'Height', 'System', 'SystemAddress', 'Body',
        'BodyID', 'Latitude', 'Longitude', 'Altitude', 'Heading',
    ),
    'SellExplorationData': ('Systems', 'Discovered', 'BaseValue', 'Bonus', 'TotalEarnings'),
    'SellOrganicData': ('MarketID', 'BioData'),
    STATISTICS: STATISTICS_FIELDS,
    'Touchdown': (
        'StarSystem', 'SystemAddress', 'Body', 'BodyID', 'BodyName', 'Latitude',
        'Longitude', 'PlayerControlled', 'NearestDestination',
        'NearestDestination_Localised',
    ),
}

# What the plugin alone sends of a line, and only for a member who said yes to it there: the
# game's own note that a jump was boosted. The page's upload leaves it out (EVENT_PAYLOAD_FIELDS in
# journalParser.ts), so the reader of uploads keeps its number.
PLUGIN_ONLY_FIELDS: dict[str, tuple[str, ...]] = {'FSDJump': ('BoostUsed',)}

_GAME_ATTACHED_FIELDS = ('GameVersion', 'GameBuild')

EVENT_PAYLOAD_ALLOWLIST: dict[str, frozenset[str]] = {
    event_type: frozenset((*fields, *PLUGIN_ONLY_FIELDS.get(event_type, ()), *_GAME_ATTACHED_FIELDS))
    for event_type, fields in _PARSER_PAYLOAD_FIELDS.items()
}


def strip_payload(event_type: str, payload: dict) -> tuple[dict, int]:
    """Strip non-allowlisted payload fields (fail-closed defense-in-depth).

    Returns ``(stripped, n_removed)``. Raises ``ValueError`` for event types
    outside the frozen allowlist.
    """
    if event_type not in JOURNAL_EVENT_ALLOWLIST:
        raise ValueError(
            f'Unknown journal event type: {event_type!r}; '
            f'allowlist = {sorted(JOURNAL_EVENT_ALLOWLIST)}',
        )
    allowed = EVENT_PAYLOAD_ALLOWLIST[event_type]
    stripped = {key: value for key, value in payload.items() if key in allowed}
    return stripped, len(payload) - len(stripped)
