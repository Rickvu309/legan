# Hover is a translucent overlay, not a solid color

Hover backgrounds are dark overlays at low opacity (`--hover-row` for rows and nav items, `--hover-control` for controls) laid over whatever surface is underneath. We chose this over a solid hover gray per surface because solid grays kept reading lighter than gray surfaces such as group heads and hovered rows, which made hovers invisible or inverted. An overlay always darkens relative to what is under it. Solid hover colors remain only where a control must stay opaque: `--hover-raised` on white Raised controls, and `color-mix` of the surface token where text sits underneath.

## Consequences

`check:ui` measures the result in a browser. A hover must read darker than its surface, and a small control inside a hovered row must still stand out.
