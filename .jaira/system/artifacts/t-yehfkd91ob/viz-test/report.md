# Visualization test report

A Markdown artifact exercising the common block types.

## Table

| Artifact | Type | Scripts | What it checks |
|---|---|:---:|---|
| `bar-chart.svg` | SVG | no | Static drawing, `<title>` tooltips |
| `line-chart.html` | HTML | **yes** | Isolated frame, hover, toggles, table view |
| `dashboard.html` | HTML | no | CSS grid, custom properties, dark mode |
| `report.md` | Markdown | no | This document |

## Task list

- [x] Static SVG
- [x] Interactive HTML
- [x] Static HTML
- [ ] Something that should fail gracefully

## Code

```ts
export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
```

```json
{ "route": "claude", "tokens": 190000, "day": "2026-10-18" }
```

## Mermaid diagram

```mermaid
flowchart LR
  A[runners job] -->|asks GitLab| B{own runners up?}
  B -- yes --> C[child pipeline on own machines]
  B -- no --> D[child pipeline on hosted runners]
```

## Image by relative path

![Bar chart](bar-chart.svg)

## Quote and emphasis

> *Color comes last.* Most bad charts pick colors first.

Inline `code`, **bold**, ~~strike~~, a [link](https://example.com), and a footnote.[^1]

[^1]: Footnotes are a GFM extension; this checks whether they render.
