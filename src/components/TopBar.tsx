import { memo, useEffect, useRef, useState } from 'react';
import type { DatasetMeta } from '../data/protocol';
import {
  DEFAULT_ENGINE_OPTIONS,
  TIMEFRAMES,
  type EngineOptions,
  type Timeframe,
} from '../engine/types';
import { formatInteger } from '../lib/format';
import { ChevronDownIcon, PlayIcon } from './Icons';

interface TopBarProps {
  datasets: DatasetMeta[];
  datasetId: string;
  timeframe: Timeframe;
  options: EngineOptions;
  replayActive: boolean;
  replayDisabled: boolean;
  loading: boolean;
  onDatasetChange: (datasetId: string) => void;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onApplyOptions: (options: EngineOptions) => void;
  onToggleReplay: () => void;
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
  datasets,
  datasetId,
  timeframe,
  options,
  replayActive,
  replayDisabled,
  loading,
  onDatasetChange,
  onTimeframeChange,
  onApplyOptions,
  onToggleReplay,
}: TopBarProps) {
  const [engineOpen, setEngineOpen] = useState(false);
  const [draft, setDraft] = useState<DraftOptions>(() => toDraft(options));
  const popoverRef = useRef<HTMLDivElement>(null);
  const source = datasets.find((dataset) => dataset.id === datasetId);
  const parsed = parseDraft(draft);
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

  useEffect(() => {
    if (!engineOpen) return;
    const closeOnPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popoverRef.current && target && !popoverRef.current.contains(target)) {
        setEngineOpen(false);
      }
    };
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEngineOpen(false);
    };
    document.addEventListener('pointerdown', closeOnPointer);
    document.addEventListener('keydown', closeOnKey);
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer);
      document.removeEventListener('keydown', closeOnKey);
    };
  }, [engineOpen]);

  const updateDraft = (field: keyof DraftOptions, value: string | boolean) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const apply = () => {
    if (!parsed.options) return;
    onApplyOptions(parsed.options);
    setEngineOpen(false);
  };

  return (
    <header className="relative z-30 flex h-11 items-stretch border-b border-hairline bg-canvas">
      <div className="flex items-center gap-2.5 pl-4 pr-3">
        <span className="size-1.5 bg-gold" aria-hidden="true" />
        <span className="text-body font-semibold tracking-[0.01em] text-ink">XAU/USD</span>
        <span className="section-label">Spot</span>
      </div>

      <div className="my-2 w-px bg-hairline" aria-hidden="true" />

      <div className="flex items-center gap-2 px-3">
        <span className="section-label">Source</span>
        <div className="relative">
          <select
            value={datasetId}
            onChange={(event) => onDatasetChange(event.target.value)}
            className="desk-select"
            aria-label="Dataset source"
          >
            {datasets.map((dataset) => (
              <option key={dataset.id} value={dataset.id}>
                {dataset.label} source · {formatInteger(dataset.bars)} bars
              </option>
            ))}
            {datasets.length === 0 && <option value={datasetId}>Loading…</option>}
          </select>
          <ChevronDownIcon className="pointer-events-none absolute right-1.5 top-1/2 size-3 -translate-y-1/2 text-faint" />
        </div>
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
              role="dialog"
              aria-label="Engine parameters"
              className="absolute right-0 top-[34px] z-50 w-[296px] border border-hairline bg-panel p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="section-label">Engine parameters</span>
                <span className="numeric text-micro text-faint">CM_MACD_EXTREME V84</span>
              </div>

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
                <p className="mt-3 text-micro text-bear">{parsed.error}</p>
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
                  <button type="button" className="desk-button" onClick={() => setEngineOpen(false)}>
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

        <button
          type="button"
          className="desk-button"
          data-active={replayActive}
          onClick={onToggleReplay}
          aria-pressed={replayActive}
          disabled={replayDisabled}
        >
          <PlayIcon className="size-2.5" />
          Replay
        </button>
      </div>

      {source && (
        <span className="sr-only">
          {source.label} base data, {formatInteger(source.bars)} candles
        </span>
      )}
    </header>
  );
}

export const TopBar = memo(TopBarImpl);
