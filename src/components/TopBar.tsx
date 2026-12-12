import { memo, useEffect, useRef, useState } from 'react';
import type { LiveStatusWithStream, PairId } from '../data/protocol';
import { PAIRS } from '../data/protocol';
import {
  DEFAULT_ENGINE_OPTIONS,
  TIMEFRAMES,
  type EngineOptions,
  type Timeframe,
} from '../engine/types';
import { STRATEGY_BY_TIMEFRAME } from '../engine/confluence';
import { ChevronDownIcon } from './Icons';

interface TopBarProps {
  pair: PairId;
  onPairChange: (pair: PairId) => void;
  timeframe: Timeframe;
  options: EngineOptions;
  liveStatus: LiveStatusWithStream | null;
  loading: boolean;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onApplyOptions: (options: EngineOptions) => void;
}

interface DraftOptions {
  fastLength: string;
  slowLength: string;
  signalLength: string;
  zeroBreakConfirmBars: string;
  firstPerZoneOnly: boolean;
}

function toDraft(options: EngineOptions): DraftOptions {
  return {
    fastLength: String(options.fastLength),
    slowLength: String(options.slowLength),
    signalLength: String(options.signalLength),
    zeroBreakConfirmBars: String(options.zeroBreakConfirmBars),
    firstPerZoneOnly: options.firstPerZoneOnly,
  };
}

function parseDraft(draft: DraftOptions): { options: EngineOptions | null; error: string | null } {
  const fast = Number(draft.fastLength);
  const slow = Number(draft.slowLength);
  const signal = Number(draft.signalLength);
  const zero = Number(draft.zeroBreakConfirmBars);

  if (![fast, slow, signal, zero].every(Number.isInteger)) {
    return { options: null, error: 'All parameters must be whole numbers.' };
  }
  if (fast < 1 || slow < 1 || signal < 1) {
    return { options: null, error: 'Lengths must be at least 1.' };
  }
  if (fast >= slow) {
    return { options: null, error: 'Fast length must be shorter than slow length.' };
  }
  if (zero < 0 || zero > 100) {
    return { options: null, error: 'Zero confirm must be between 0 and 100.' };
  }
  return {
    options: {
      fastLength: fast,
      slowLength: slow,
      signalLength: signal,
      zeroBreakConfirmBars: zero,
      firstPerZoneOnly: draft.firstPerZoneOnly,
    },
    error: null,
  };
}

function TopBarImpl({
  pair,
  onPairChange,
  timeframe,
  options,
  liveStatus,
  loading,
  onTimeframeChange,
  onApplyOptions,
}: TopBarProps) {
  const [engineOpen, setEngineOpen] = useState(false);
  const [draft, setDraft] = useState<DraftOptions>(() => toDraft(options));
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const parsed = parseDraft(draft);
  // Liveness is the connection itself: the server already drops `connected`
  // after 3 consecutive failed polls/heartbeats. The last-tick age is not a
  // liveness signal — the Binance ticker heartbeat is ~1 s, but a quiet
  // market can still leave the last trade seconds old, so a tick age above
  // 15 s is normal there, not a pause.
  const liveNow =
    liveStatus !== null && liveStatus.connected && liveStatus.streamOpen;
  const feedKnown = liveStatus !== null && liveStatus.connected;
  const liveLabel = liveNow ? 'LIVE' : feedKnown ? 'PAUSED' : 'CONNECTING';
  const sourceLabel = liveStatus?.sourceLabel ?? null;
  // Non-PP1 timeframes (5m RSI2) take entries from another rule; the MACD
  // lengths still drive the pane and zone columns, but not the entries.
  const plan = STRATEGY_BY_TIMEFRAME[timeframe];
  const nonPp1 = plan.source !== 'PP1';
  const defaultsActive =
    parsed.options !== null &&
    parsed.options.fastLength === DEFAULT_ENGINE_OPTIONS.fastLength &&
    parsed.options.slowLength === DEFAULT_ENGINE_OPTIONS.slowLength &&
    parsed.options.signalLength === DEFAULT_ENGINE_OPTIONS.signalLength &&
    parsed.options.zeroBreakConfirmBars === DEFAULT_ENGINE_OPTIONS.zeroBreakConfirmBars &&
    !parsed.options.firstPerZoneOnly;

  useEffect(() => {
    if (!engineOpen) return;
    setDraft(toDraft(options));
  }, [engineOpen, options]);

  const closeEngine = (refocus: boolean) => {
    setEngineOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!engineOpen) return;
    // Move focus into the dialog on open (WCAG modal-dialog pattern).
    dialogRef.current?.querySelector<HTMLElement>('input, button:not([disabled])')?.focus();
    const closeOnPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        setEngineOpen(false);
      }
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeEngine(true);
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = [
        ...dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled])',
        ),
      ];
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('pointerdown', closeOnPointer);
    document.addEventListener('keydown', closeOnKey);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer);
      document.removeEventListener('keydown', closeOnKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineOpen]);

  const updateDraft = (field: keyof DraftOptions, value: string | boolean) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const apply = () => {
    if (!parsed.options) return;
    onApplyOptions(parsed.options);
    closeEngine(true);
  };

  return (
    <header className="topbar relative z-30 flex h-11 items-stretch border-b border-hairline bg-canvas">
      <nav className="flex items-stretch pl-2" aria-label="Pair">
        {PAIRS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="tf-tab text-body font-semibold tracking-[0.01em]"
            data-active={item.id === pair}
            onClick={() => onPairChange(item.id)}
            aria-pressed={item.id === pair}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="my-2 w-px bg-hairline" aria-hidden="true" />

      <div className="flex items-center gap-2 px-3">
        <span
          className={`size-1.5 rounded-full ${liveNow ? 'bg-bull' : feedKnown ? 'bg-gold' : 'bg-bear'}`}
          aria-hidden="true"
        />
        <span className="section-label max-sm:hidden">
          {sourceLabel ? `${sourceLabel} live` : 'Live feed'}
        </span>
        <span className={`numeric text-micro ${liveNow ? 'text-bull' : feedKnown ? 'text-gold' : 'text-bear'}`}>
          {liveLabel}
        </span>
      </div>

      <div className="my-2 w-px bg-hairline" aria-hidden="true" />

      <nav className="flex items-stretch" aria-label="Timeframe">
        {TIMEFRAMES.map((item) => (
          <button
            key={item}
            type="button"
            className="tf-tab numeric"
            data-active={item === timeframe}
            onClick={() => onTimeframeChange(item)}
            aria-pressed={item === timeframe}
          >
            {item}
          </button>
        ))}
      </nav>

      <div className="ml-auto flex items-center gap-2 pr-4">
        {loading && (
          <span className="numeric text-micro text-gold" aria-live="polite">
            COMPUTING
          </span>
        )}

        <div ref={popoverRef} className="relative">
          <button
            ref={triggerRef}
            type="button"
            className="desk-button numeric"
            data-active={engineOpen}
            aria-expanded={engineOpen}
            aria-haspopup="dialog"
            onClick={() => setEngineOpen((open) => !open)}
          >
            MACD {options.fastLength} · {options.slowLength} · {options.signalLength}
            {options.firstPerZoneOnly && <span className="text-gold">1/Z</span>}
            <ChevronDownIcon className="size-3 text-faint" />
          </button>

          {engineOpen && (
            <div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Engine parameters"
              className="absolute right-0 top-[34px] z-50 w-[296px] border border-hairline bg-panel p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="section-label">Engine parameters</span>
                <span className="numeric text-micro text-faint">CM_MACD_EXTREME V84</span>
              </div>

              {nonPp1 && (
                <p className="mt-2 text-micro text-faint">
                  {timeframe} entries come from {plan.source} — these lengths move the MACD pane
                  only.
                </p>
              )}

              <div className="mt-3 grid grid-cols-3 gap-2">
                {(
                  [
                    ['fastLength', 'Fast'],
                    ['slowLength', 'Slow'],
                    ['signalLength', 'Signal'],
                  ] as const
                ).map(([field, label]) => (
                  <label key={field} className="block">
                    <span className="section-label">{label}</span>
                    <input
                      className="number-input mt-1"
                      type="number"
                      min={1}
                      max={500}
                      value={draft[field]}
                      disabled={nonPp1}
                      aria-invalid={parsed.error ? true : undefined}
                      aria-describedby={parsed.error ? 'engine-params-error' : undefined}
                      onChange={(event) => updateDraft(field, event.target.value)}
                    />
                  </label>
                ))}
              </div>

              <div className="mt-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-label text-ink">Zero confirm</div>
                  <div className="text-micro text-faint">Bars required to confirm a side flip.</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    className="number-input w-14 text-right"
                    type="number"
                    min={0}
                    max={100}
                    value={draft.zeroBreakConfirmBars}
                    onChange={(event) => updateDraft('zeroBreakConfirmBars', event.target.value)}
                    aria-label="Zero confirm bars"
                    aria-invalid={parsed.error ? true : undefined}
                    aria-describedby={parsed.error ? 'engine-params-error' : undefined}
                  />
                  <span className="text-micro text-faint">bars</span>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-3 border-t border-hairline pt-3">
                <div>
                  <div className="text-label text-ink">First per zone</div>
                  <div className="text-micro text-faint">Limit each zone to its first signal.</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.firstPerZoneOnly}
                  aria-label="First per zone only"
                  className="switch"
                  onClick={() => updateDraft('firstPerZoneOnly', !draft.firstPerZoneOnly)}
                />
              </div>

              {parsed.error ? (
                <p id="engine-params-error" role="alert" className="mt-3 text-micro text-bear">
                  {parsed.error}
                </p>
              ) : (
                <p className="mt-3 text-micro text-faint">
                  Defaults are byte-for-byte parity with the Python reference.
                </p>
              )}

              <div className="mt-3 flex items-center justify-between border-t border-hairline pt-3">
                <button
                  type="button"
                  className="text-micro uppercase tracking-[0.12em] text-muted hover:text-ink"
                  onClick={() => setDraft(toDraft(DEFAULT_ENGINE_OPTIONS))}
                  disabled={defaultsActive}
                >
                  Reset defaults
                </button>
                <div className="flex items-center gap-1.5">
                  <button type="button" className="desk-button" onClick={() => closeEngine(true)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="desk-button desk-button--primary"
                    onClick={apply}
                    disabled={!parsed.options}
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export const TopBar = memo(TopBarImpl);
