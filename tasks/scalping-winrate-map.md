# Capability Map: Scalping win-rate research

Approved scope: build a causal multi-timeframe scalping research pipeline and
only wire a profile into the live signal desk when unseen data proves it
profitable after the user's costs. This is analysis/signals only; the app does
not place broker orders.

| Module id | Responsibility | Depends on |
|---|---|---|
| `mtf-entry-model` | 5m closed-candle trend context + confirmed 1m pullback entry | — |
| `trade-simulator` | Next-open entries, 1m first-touch exits, fees, sessions and risk stats | `mtf-entry-model` |
| `walk-forward-sweep` | Parameter search and chronological out-of-sample evaluation per asset | `trade-simulator` |
| `qualified-profile-wiring` | Display/use a tested pair profile in the live desk, only if it passes | `walk-forward-sweep` |

Build order: `mtf-entry-model` → `trade-simulator` → `walk-forward-sweep` →
`qualified-profile-wiring`.

If no profile passes, the live defaults remain unchanged and the report says
no profile qualified. That is a valid result, not a reason to weaken the gate.

