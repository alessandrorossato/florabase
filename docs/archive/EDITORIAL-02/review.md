# Root README review for the first post-beta.20 batch

The documentation source at `b07f2f67` keeps the public beta release list, install and
upgrade paths separate from development. The batch label EDITORIAL-02 identifies this
review only and adds no product capability.

- Checked the [README](../../../README.md) against [Compose](../../../compose.yaml) and
  [installation](../../operate/installation.md). Choosing the Compose file alone does
  not pin the three images. A database revision change triggers the additional database
  dump. The paired off-host backup remains necessary on every upgrade.
- Checked the [Schedule guide](../../features/activity/schedule.md) and
  [offline workflows](../../user-guide/daily-use.md). Journal recording is optional
  for eligible completions. A new offline sowing needs server acceptance before printing.
- The previous `what-works-today` anchor remains available. The source passed the
  documentation gate. The hosted GitHub rendering has not been inspected.
