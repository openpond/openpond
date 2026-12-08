# Desktop Netron renderer

Run `python3 scripts/netron/bundle.py` from the OpenPond checkout after installing workspace dependencies. The script verifies the pinned wheel digest before extracting source and bundles the browser viewer and layout worker with esbuild. Commit the generated frame and script together with the source changes. Preserve upstream inline license notices and the MIT notice in `apps/web/public/netron/LICENSE.txt`. Check that notice against the new distribution on every upgrade.

The only reader exposed by the embedded host is Netron's experimental message reader. Desktop sends a single serialized display graph over a transferred message port. The frame runs with an opaque origin, without access to account credentials or host files. Layout runs in a local blob worker. The host suppresses telemetry, external asset requests, URL navigation and upstream file opening. Desktop owns export and rechecks access before writing.

The view reports selected node names. Desktop resolves them against the current graph's advertised section IDs. The frame cannot supply a URL, model identity or arbitrary request. Nodes without a child section retain the standard Netron inspector.

On upgrades, inspect upstream Host, View, message and worker changes. Confirm the frame's content security policy survives template extraction. Check cold startup without opening Architecture, then open a retained overview, click a layer, inspect a tensor, return by keyboard and switch models. Verify the network trace contains no external viewer traffic. Reopen an exported section in stock Netron offline and compare its identity, shapes, connections and omissions.
