import { useState } from 'react';
import { formatDateTimeInput, formatStamp, formatTime, parseDateTimeInput } from '../lib/format';
import { PauseIcon, PlayIcon, StepIcon } from './Icons';

export const REPLAY_SPEEDS = [1, 5, 20, 100] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

interface ReplayControlsProps {
  playing: boolean;
  speed: ReplaySpeed;
  cursor: number;
  cursorTime: number;
  bars: number;
  onTogglePlay: () => void;
  onStep: () => void;
  onSpeedChange: (speed: ReplaySpeed) => void;
  onSeek: (barIndex: number) => void;
  onJump: (utcSeconds: number) => void;
}

export function ReplayControls({
  playing,
  speed,
  cursor,
  cursorTime,
  bars,
  onTogglePlay,
  onStep,
  onSpeedChange,
  onSeek,
  onJump,
}: ReplayControlsProps) {
  // null means "follow the replay cursor"; while the operator is typing we
  // freeze the draft so the clock cannot overwrite their input. Deriving the
  // value avoids a state sync on every replay tick.
  const [draft, setDraft] = useState<string | null>(null);
  const jumpValue = draft ?? formatDateTimeInput(cursorTime);
  const parsedJump = parseDateTimeInput(jumpValue);
  const progress = bars <= 1 ? 0 : ((cursor + 1) / bars) * 100;

  return (
    <section className="border-b border-hairline px-3 py-3" aria-label="Replay transport">
      <div className="flex items-center justify-between">
        <span className="section-label">Replay</span>
        <span className="numeric text-micro text-muted">{progress.toFixed(1)}%</span>
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <button
          type="button"
          className="desk-button desk-button--primary icon-button"
          onClick={onTogglePlay}
          aria-label={playing ? 'Pause replay' : 'Play replay'}
          title={playing ? 'Pause' : 'Play'}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          type="button"
          className="desk-button icon-button"
          onClick={onStep}
          aria-label="Step forward one bar"
          title="Step +1 bar"
          disabled={cursor >= bars - 1}
        >
          <StepIcon />
        </button>

        <div className="ml-auto flex items-stretch border border-hairline" role="group" aria-label="Replay speed">
          {REPLAY_SPEEDS.map((value) => (
            <button
              key={value}
              type="button"
              className="speed-button numeric"
              data-active={value === speed}
              onClick={() => onSpeedChange(value)}
              aria-pressed={value === speed}
            >
              {value}×
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-2">
        <span className="numeric text-label text-ink">{formatStamp(cursorTime, true)}</span>
        <span className="numeric text-micro text-faint">
          {cursor + 1} / {bars}
        </span>
      </div>

      <input
        type="range"
        className="replay-range mt-2.5"
        min={0}
        max={Math.max(0, bars - 1)}
        step={1}
        value={cursor}
        onChange={(event) => onSeek(Number(event.target.value))}
        aria-label="Replay position"
      />

      <div className="mt-2.5 flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            type="text"
            inputMode="numeric"
            spellCheck={false}
            autoComplete="off"
            className="desk-input w-full pr-9 text-micro"
            value={jumpValue}
            placeholder="YYYY-MM-DD HH:mm"
            onChange={(event) => setDraft(event.target.value)}
            onFocus={() => {
              if (draft === null) setDraft(formatDateTimeInput(cursorTime));
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && parsedJump !== null) {
                onJump(parsedJump);
                setDraft(null);
                event.currentTarget.blur();
              }
            }}
            aria-label="Jump to UTC date and time"
            aria-invalid={draft !== null && draft.trim().length > 0 && parsedJump === null}
          />
          <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-micro text-faint">
            UTC
          </span>
        </div>
        <button
          type="button"
          className="desk-button"
          disabled={parsedJump === null}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (parsedJump !== null) {
              onJump(parsedJump);
              setDraft(null);
            }
          }}
        >
          Jump
        </button>
      </div>
      <p className="mt-1.5 text-micro text-faint">YYYY-MM-DD HH:mm · UTC market time.</p>
    </section>
  );
}

export function replayTimeLabel(seconds: number): string {
  return `${formatTime(seconds, true)} UTC`;
}
