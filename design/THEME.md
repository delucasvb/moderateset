# Moderateset — theme tokens

Dark theme only. Values taken from `prototype.dc.html`; use these as CSS variables.

## Surfaces

| Token | Hex | Used for |
| --- | --- | --- |
| `--bg-sidebar` | `#141413` | Left session list |
| `--bg-details` | `#181816` | Right details panel |
| `--bg-tabbar` | `#1B1A18` | Terminal tab bar |
| `--bg-tab-inactive` | `#2C2B28` | Inactive terminal tab |
| `--bg-terminal` | `#0E0E0D` | Terminal area and active tab |
| `--bg-row-selected` | `#2A2926` | Selected session row |
| `--bg-input` | `#1F1E1C` | Inputs, selects, secondary buttons |
| `--bg-toast` | `#2E2D2A` | Copy confirmation toast |

## Lines

| Token | Hex |
| --- | --- |
| `--border` | `#2C2B28` |
| `--border-input` | `#3A3935` |

## Text

| Token | Hex | Used for |
| --- | --- | --- |
| `--text` | `#ECEAE4` | Primary text; also the fill of primary buttons (Play, Resume) with `--bg-sidebar` as their icon/text colour |
| `--text-strong-muted` | `#CFCBC3` | Inactive tab labels on hover |
| `--text-label` | `#B5B1A9` | Field labels |
| `--text-muted` | `#9A968E` | Meta lines, section headers; inactive tab labels |
| `--text-faint` | `#6E6B65` | Drag handles |

## Status and accents

| Token | Hex | Meaning |
| --- | --- | --- |
| `--status-in-progress` | `#72B3D3` | In Progress (blue); also the "running" label |
| `--status-parked` | `#E0A050` | Parked (orange); also the filled pin icon |
| `--status-done` | `#7CC48A` | Done (green) |

## Type

- UI: IBM Plex Sans 400 / 500 / 600, fallback `-apple-system, "Helvetica Neue", sans-serif`
- Terminal, paths, notes field: IBM Plex Mono 400 / 500, fallback `Menlo, monospace`
- Sizes: 18 app title, 14 body, 13 tabs, 12 meta and labels, 11 section headers (600, 0.08em tracking)

## Layout

- Window reference size 1440 × 900
- Left panel 320 px, right details panel 340 px (collapsible), terminal fills the rest
- Tab bar 44 px high; icon buttons 32 × 32; row radius 8 px; input radius 6 px
