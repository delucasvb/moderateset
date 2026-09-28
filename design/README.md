# Design reference

- `prototype.dc.html` — the approved clickable prototype, exported from the design canvas. It uses the canvas's own component runtime (`<x-dc>`, `<sc-for>`, `DCLogic`), so it does **not** run standalone. Treat it as the source of truth for layout, copy, colours and interaction behaviour; rebuild it in React, don't port the runtime.
- Live version to click through: https://claude.ai/artifact/2udhCgENsi4g2KK2YcDo5Q
- `THEME.md` — colour, type and layout tokens extracted from the prototype.
