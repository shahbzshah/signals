import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type CandlestickData,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LineData,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnalysisSnapshot, LiveStatusWithStream } from '../data/protocol';
import { lowerBoundSignalBar } from '../data/protocol';
import { TIMEFRAME_SECONDS } from '../engine/types';
import { barRemaining, formatRemaining } from './chartCountdown';
import { exitMarkersForWindow, hasExitAtBar } from './tradeMarkers';
import {
  clamp,
  formatDate,
  formatMacd,
  formatPrice,
  formatSignedPrice,
  formatTime,
  utcParts,
} from '../lib/format';

// Wickline "crimson" dark preset (wickline-ref public/js/theme.js) + its dark
// chart chrome (chart-view.js THEMES.dark). Tokens in styles/tokens.css match.
const BULL = '#2EBD85';
const BEAR = '#F6465D';
const MUTED = '#A8A4A6'; // scale text
const SIG = '#8D898B'; // muted: MACD signal line, zero level
const GRID = '#1B1B1F';
const HAIRLINE = '#26262B';
const CROSSHAIR = '#77737A';
const LABEL_BG = '#3E3D3F'; // mix(chartBg, text, 0.22) per Wickline theme.js
const ACCENT = '#E5484D';

const BULL_VOLUME = 'rgba(46, 189, 133, 0.5)';
const BEAR_VOLUME = 'rgba(246, 70, 93, 0.5)';

const VISIBLE_BARS = 150;

interface ChartWorkspaceProps {
  data: AnalysisSnapshot;
  /** Changes only when the series identity changes (timeframe/options). */
  snapshotKey: string;
  /** Increments on every tick-driven snapshot: the chart updates in place. */
  liveSeq: number;
  focusToken: number;
  focusBar: number | null;
  /** Feed status heartbeat; its lastTick clocks the bar-close countdown. */
  liveStatus?: LiveStatusWithStream | null;
  /** Pair label for the legend (XAU/USD, BTC/USD, NAS100). */
  pairLabel?: string;
}

interface SeriesBundle {
  candles: ISeriesApi<'Candlestick'>;
  volume: ISeriesApi<'Histogram'>;
  macdGreen: ISeriesApi<'Line'>;
  macdRed: ISeriesApi<'Line'>;
  macdSignal: ISeriesApi<'Line'>;
  extremeGreen: ISeriesApi<'Line'>;
  extremeRed: ISeriesApi<'Line'>;
  markers: ISeriesMarkersPluginApi<Time>;
}

interface MacdState {
  time: number | null;
  green: boolean | null;
  macd: number;
  valid: boolean;
}

function tickMark(time: Time, type: TickMarkType): string | null {
  if (typeof time !== 'number') return null;
  const { year, month, day, hours, minutes } = utcParts(time);
  const monthName = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][
    month
  ] ?? '';
  switch (type) {
    case TickMarkType.Year:
      return String(year);
    case TickMarkType.Month:
      return `${monthName} '${String(year).slice(2)}`;
    case TickMarkType.DayOfMonth:
      return `${String(day).padStart(2, '0')} ${monthName}`;
    case TickMarkType.Time:
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    case TickMarkType.TimeWithSeconds:
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    default:
      return null;
  }
}

interface BuiltWindow {
  candles: CandlestickData<UTCTimestamp>[];
  volume: { time: UTCTimestamp; value: number; color: string }[];
  green: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[];
  red: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[];
  signal: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[];
  macdState: MacdState;
}

function buildWindow(data: AnalysisSnapshot, start: number, end: number): BuiltWindow {
  const candles: CandlestickData<UTCTimestamp>[] = [];
  const volume: { time: UTCTimestamp; value: number; color: string }[] = [];
  const green: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = [];
  const red: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = [];
  const signal: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = [];

  const value = (index: number) => data.macd[index] ?? Number.NaN;
  const signalValue = (index: number) => data.signal[index] ?? Number.NaN;
  const valid = (index: number) =>
    Number.isFinite(value(index)) && Number.isFinite(signalValue(index));
  const isGreen = (index: number) => value(index) >= signalValue(index);

  for (let index = start; index < end; index += 1) {
    const time = data.time[index] as UTCTimestamp;
    const open = data.open[index] ?? 0;
    const close = data.close[index] ?? 0;

    candles.push({
      time,
      open,
      high: data.high[index] ?? 0,
      low: data.low[index] ?? 0,
      close,
    });
    volume.push({
      time,
      value: data.volume[index] ?? 0,
      color: close >= open ? BULL_VOLUME : BEAR_VOLUME,
    });

    if (!valid(index)) {
      green.push({ time });
      red.push({ time });
      signal.push({ time });
      continue;
    }

    const macd = value(index);
    const sig = signalValue(index);
    const currentGreen = isGreen(index);
    const nextValid = index + 1 < end && valid(index + 1);
    const nextGreen = nextValid ? isGreen(index + 1) : currentGreen;

    // A value at the pivot bar lets the newly-coloured line join the previous
    // segment without a one-bar gap. The other series ends at the pivot.
    if (currentGreen || (!currentGreen && nextValid && nextGreen)) {
      green.push({ time, value: macd });
    } else {
      green.push({ time });
    }

    if (!currentGreen || (currentGreen && nextValid && !nextGreen)) {
      red.push({ time, value: macd });
    } else {
      red.push({ time });
    }

    signal.push({ time, value: sig });
  }

  const lastIndex = end - 1;
  const macdState: MacdState = valid(lastIndex)
    ? {
        time: data.time[lastIndex] ?? null,
        green: isGreen(lastIndex),
        macd: value(lastIndex),
        valid: true,
      }
    : { time: null, green: null, macd: 0, valid: false };

  return { candles, volume, green, red, signal, macdState };
}

interface ExtremeDots {
  green: LineData<UTCTimestamp>[];
  red: LineData<UTCTimestamp>[];
}

function buildExtremeDots(data: AnalysisSnapshot, start: number, end: number): ExtremeDots {
  const greenMap = new Map<number, number>();
  const redMap = new Map<number, number>();
  const signals = data.signals;
  const from = lowerBoundSignalBar(signals, start);
  const to = lowerBoundSignalBar(signals, end);
  const windowStartTime = data.time[start] ?? 0;
  const windowEndTime = data.time[end - 1] ?? 0;

  for (let index = from; index < to; index += 1) {
    const extremeTime = signals.extremeTime[index] ?? 0;
    if (!Number.isFinite(extremeTime)) continue;
    if (extremeTime < windowStartTime || extremeTime > windowEndTime) continue;
    const extremeMacd = signals.extremeMacd[index] ?? 0;
    if (signals.action[index] === 1) greenMap.set(extremeTime, extremeMacd);
    else redMap.set(extremeTime, extremeMacd);
  }

  const toData = (map: Map<number, number>): LineData<UTCTimestamp>[] =>
    [...map.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, value]) => ({ time: time as UTCTimestamp, value }));

  return { green: toData(greenMap), red: toData(redMap) };
}

function buildMarkers(
  data: AnalysisSnapshot,
  start: number,
  end: number,
  asOfBar: number,
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const signals = data.signals;
  const from = lowerBoundSignalBar(signals, start);
  const to = lowerBoundSignalBar(signals, end);

  for (let index = from; index < to; index += 1) {
    const buy = signals.action[index] === 1;
    markers.push({
      time: (signals.time[index] ?? 0) as UTCTimestamp,
      position: buy ? 'belowBar' : 'aboveBar',
      color: buy ? BULL : BEAR,
      shape: buy ? 'arrowUp' : 'arrowDown',
      size: 1,
    });
  }

  // Exit dots for trades that closed on a bar in this window.
  markers.push(...exitMarkersForWindow(signals, data.time, start, end, asOfBar));

  return markers;
}

export function ChartWorkspace({ data, snapshotKey, liveSeq, focusToken, focusBar, liveStatus, pairLabel = 'XAU/USD' }: ChartWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const bundleRef = useRef<SeriesBundle | null>(null);
  const dataRef = useRef<AnalysisSnapshot | null>(null);
  const windowRef = useRef({ start: 0, end: 0 });
  const macdStateRef = useRef<MacdState>({ time: null, green: null, macd: 0, valid: false });
  const nextSignalRef = useRef(0);
  const followRef = useRef(true);
  // Right edge (`range.to`) last placed by follow itself; a pan away from
  // this point is the operator taking over (see the scroll effect below).
  const lastFollowToRef = useRef<number | null>(null);
  // Mirrors followRef for rendering Wickline's "go to latest" button.
  const [following, setFollowing] = useState(true);
  // Exchange clock minus local clock, sampled when a new bar first arrives;
  // the countdown hides until a live bar has been seen (see chartCountdown).
  const exchangeOffsetRef = useRef<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const internalRef = useRef(false);
  // The operator panned the price scale by hand (vertical drag): the price
  // view stays where they put it until they double-tap to reset. While set,
  // neither a time pan nor a new bar re-enables price auto-scale.
  const pricePannedRef = useRef(false);
  const macdOverlayRef = useRef<HTMLDivElement>(null);
  const tradeLinesRef = useRef<IPriceLine[]>([]);
  const lastAppliedRef = useRef<{ time: number; open: number; high: number; low: number; close: number; volume: number } | null>(null);
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);

  dataRef.current = data;

  const activeBar = data.bars - 1;
  const displayBar = clamp(hoveredBar ?? activeBar, 0, data.bars - 1);

  // The bar outcomes are allowed to show up to the live edge.
  const getAsOfBar = useCallback(() => {
    const current = dataRef.current;
    if (!current) return 0;
    return current.bars - 1;
  }, []);

  // Widen the price axis just enough to show a whole trade plan (SL..TP).
  // Price lines do not affect auto-scale, so without this the stop can sit
  // below the visible range even when the entry bar is centred. Setting a
  // manual range pauses auto-scale; it resumes when replay plays, the
  // operator pans, or a new analysis loads (see those call sites).
  const fitPriceToTrade = useCallback((stopLoss: number, takeProfit: number) => {
    const chart = chartRef.current;
    if (!chart) return;
    const scale = chart.priceScale('right', 0);
    const range = scale.getVisibleRange();
    const pad = Math.max((takeProfit - stopLoss) * 0.2, 1);
    const low = Math.min(range?.from ?? stopLoss, stopLoss) - pad;
    const high = Math.max(range?.to ?? takeProfit, takeProfit) + pad;
    if (Number.isFinite(low) && Number.isFinite(high) && high > low) {
      scale.setVisibleRange({ from: low, to: high });
    }
  }, []);

  const resumeAutoScale = useCallback(() => {
    chartRef.current?.priceScale('right', 0).setAutoScale(true);
  }, []);

  const updateOverlayGeometry = useCallback(() => {
    const chart = chartRef.current;
    const overlay = macdOverlayRef.current;
    if (!chart || !overlay) return;
    const height = chart.panes()[0]?.getHeight() ?? 0;
    overlay.style.top = `${height}px`;
  }, []);

  const updateMarkers = useCallback((start: number, end: number) => {
    const bundle = bundleRef.current;
    const current = dataRef.current;
    if (!bundle || !current) return;

    const safeStart = Math.max(0, Math.min(start, current.bars));
    const safeEnd = Math.max(safeStart, Math.min(end, current.bars));
    if (safeEnd <= safeStart) {
      bundle.markers.setMarkers([]);
      bundle.extremeGreen.setData([]);
      bundle.extremeRed.setData([]);
      return;
    }

    bundle.markers.setMarkers(buildMarkers(current, safeStart, safeEnd, getAsOfBar()));
    const dots = buildExtremeDots(current, safeStart, safeEnd);
    bundle.extremeGreen.setData(dots.green);
    bundle.extremeRed.setData(dots.red);
  }, [getAsOfBar]);

  const updateArrows = useCallback((start: number, end: number) => {
    const bundle = bundleRef.current;
    const current = dataRef.current;
    if (!bundle || !current) return;
    const safeStart = Math.max(0, Math.min(start, current.bars));
    const safeEnd = Math.max(safeStart, Math.min(end, current.bars));
    bundle.markers.setMarkers(buildMarkers(current, safeStart, safeEnd, getAsOfBar()));
  }, [getAsOfBar]);

  const applyWindow = useCallback(
    (
      start: number,
      end: number,
      options: { preserve?: boolean; visibleBars?: number } = {},
    ) => {
      const chart = chartRef.current;
      const bundle = bundleRef.current;
      const current = dataRef.current;
      if (!chart || !bundle || !current) return;
      if (end <= start) return;

      internalRef.current = true;
      const previous = windowRef.current;
      const previousRange = chart.timeScale().getVisibleLogicalRange();

      const built = buildWindow(current, start, end);
      bundle.candles.setData(built.candles);
      bundle.volume.setData(built.volume);
      bundle.macdGreen.setData(built.green);
      bundle.macdRed.setData(built.red);
      bundle.macdSignal.setData(built.signal);
      macdStateRef.current = built.macdState;

      windowRef.current = { start, end };
      nextSignalRef.current = lowerBoundSignalBar(current.signals, start);
      updateMarkers(start, end);

      const length = end - start;
      const visible =
        options.visibleBars !== undefined ? Math.min(options.visibleBars, length) : null;

      if (visible !== null) {
        const from = Math.max(0, length - visible - 2);
        chart.timeScale().setVisibleLogicalRange({ from, to: length + 2 });
        lastFollowToRef.current = length + 2;
      } else if (options.preserve && previousRange) {
        const shift = previous.start - start;
        chart.timeScale().setVisibleLogicalRange({
          from: previousRange.from + shift,
          to: previousRange.to + shift,
        });
      }

      internalRef.current = false;
    },
    [updateMarkers],
  );

  // Centre the chart on a bar and fit the price axis to a trade plan.
  // Deliberately synchronous: the earlier 180ms rAF slide never visibly
  // moved the chart (the frame chain did not run to completion in the
  // verification browser), so a tap now jumps straight to the trade.
  const centerOnBar = useCallback(
    (barIndex: number, onDone?: () => void) => {
      const chart = chartRef.current;
      const current = dataRef.current;
      if (!chart || !current) return;
      const target = clamp(barIndex, 0, current.bars - 1);
      // The window is the whole series, so the target is always inside it.
      const length = current.bars;
      const local = target;
      const span = Math.min(VISIBLE_BARS, length);
      const from = clamp(local - Math.floor(span / 2), 0, Math.max(0, length - span));
      const to = from + span;

      internalRef.current = true;
      chart.timeScale().setVisibleLogicalRange({ from, to });
      internalRef.current = false;
      lastFollowToRef.current = null;
      onDone?.();
    },
    [applyWindow],
  );

  const followToEdge = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const { start, end } = windowRef.current;
    const length = end - start;
    const span = Math.max(30, range.to - range.from);
    internalRef.current = true;
    // +2 (not +3): matches the continuous-scroll target at progress 0
    // (last index length-1, +3 margin), so the two never fight/pull back.
    chart.timeScale().setVisibleLogicalRange({ from: length + 2 - span, to: length + 2 });
    internalRef.current = false;
    lastFollowToRef.current = length + 2;
  }, []);

  const appendMacd = useCallback((index: number) => {
    const bundle = bundleRef.current;
    const current = dataRef.current;
    if (!bundle || !current) return;

    const time = current.time[index] as UTCTimestamp;
    const macd = current.macd[index] ?? Number.NaN;
    const sig = current.signal[index] ?? Number.NaN;
    const previous = macdStateRef.current;

    if (!Number.isFinite(macd) || !Number.isFinite(sig)) {
      bundle.macdGreen.update({ time });
      bundle.macdRed.update({ time });
      bundle.macdSignal.update({ time });
      macdStateRef.current = { time: null, green: null, macd: 0, valid: false };
      return;
    }

    const green = macd >= sig;
    const previousTime = index > 0 ? (current.time[index - 1] as UTCTimestamp) : null;

    if (green) {
      if (previous.valid && previous.green === false && previous.time === previousTime) {
        bundle.macdGreen.update({
          time: previous.time as UTCTimestamp,
          value: previous.macd,
        });
      }
      bundle.macdGreen.update({ time, value: macd });
      bundle.macdRed.update({ time });
    } else {
      if (previous.valid && previous.green === true && previous.time === previousTime) {
        bundle.macdRed.update({ time: previous.time as UTCTimestamp, value: previous.macd });
      }
      bundle.macdRed.update({ time, value: macd });
      bundle.macdGreen.update({ time });
    }

    bundle.macdSignal.update({ time, value: sig });
    macdStateRef.current = { time: current.time[index] ?? null, green, macd, valid: true };
  }, []);

  const appendBar = useCallback(
    (index: number) => {
      const bundle = bundleRef.current;
      const current = dataRef.current;
      if (!bundle || !current) return;

      const time = current.time[index] as UTCTimestamp;
      const open = current.open[index] ?? 0;
      const close = current.close[index] ?? 0;
      bundle.candles.update({
        time,
        open,
        high: current.high[index] ?? 0,
        low: current.low[index] ?? 0,
        close,
      });
      bundle.volume.update({
        time,
        value: current.volume[index] ?? 0,
        color: close >= open ? BULL_VOLUME : BEAR_VOLUME,
      });
      appendMacd(index);
      windowRef.current = { start: windowRef.current.start, end: index + 1 };

      const signals = current.signals;
      let next = nextSignalRef.current;
      while (next < signals.count && (signals.barIndex[next] ?? 0) <= index) next += 1;
      if (next !== nextSignalRef.current) {
        nextSignalRef.current = next;
        updateArrows(windowRef.current.start, index + 1);
      } else if (hasExitAtBar(signals, index)) {
        // A trade closed on this bar with no new signal firing: refresh the
        // markers so its exit dot appears as the playhead passes it.
        updateArrows(windowRef.current.start, index + 1);
      }

      // The window is the whole series and only grows: a new bar appends
      // and the range is left alone, so a panned view never gets yanked.
    },
    [appendMacd, updateArrows],
  );

  // Create the chart once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // Wickline chart-view.js chartOptions(): system font at 12px, solid
    // crosshair, rightOffset 10. Bottom margin stays at 0.24 (not Wickline's
    // 0.12) because our volume histogram overlays the price pane.
    const chart = createChart(container, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0F0F11' },
        textColor: MUTED,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, sans-serif',
        fontSize: 12,
        attributionLogo: false,
        panes: {
          enableResize: true,
          separatorColor: HAIRLINE,
          separatorHoverColor: 'rgba(229, 72, 77, 0.3)',
        },
      },
      grid: {
        vertLines: { color: GRID },
        horzLines: { color: GRID },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: CROSSHAIR,
          width: 1,
          style: LineStyle.Solid,
          labelBackgroundColor: LABEL_BG,
        },
        horzLine: {
          color: CROSSHAIR,
          width: 1,
          style: LineStyle.Solid,
          labelBackgroundColor: LABEL_BG,
        },
      },
      rightPriceScale: {
        borderColor: HAIRLINE,
        scaleMargins: { top: 0.1, bottom: 0.24 },
      },
      timeScale: {
        borderColor: HAIRLINE,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        // followToEdge owns range shifting; the library default would shift
        // again on every new bar (+2 bars per bar, drifting into whitespace).
        shiftVisibleRangeOnNewBar: false,
        barSpacing: 8,
        minBarSpacing: 0.5,
        tickMarkFormatter: tickMark,
      },
      localization: {
        locale: 'en-US',
        timeFormatter: (time: Time) =>
          typeof time === 'number' ? `${formatDate(time)} ${formatTime(time)} UTC` : '',
      },
      handleScroll: {
        // Wheel zooms the time scale (handleScale.mouseWheel); scrolling
        // the wheel must not also pan time, or zoom fights the drag.
        mouseWheel: false,
        pressedMouseMove: true,
        horzTouchDrag: true,
        // Vertical touch drag pans the price scale — the user moves the
        // chart up/down with a finger. Mouse vertical drag is handled
        // below (the library has no vertical mouse pan).
        vertTouchDrag: true,
      },
      handleScale: {
        axisPressedMouseMove: { time: true, price: true },
        mouseWheel: true,
        pinch: true,
      },
    });

    const candles = chart.addSeries(
      CandlestickSeries,
      {
        upColor: BULL,
        downColor: BEAR,
        borderVisible: false,
        wickUpColor: BULL,
        wickDownColor: BEAR,
        // Dashed last-price line across the pane (matches the axis tag).
        priceLineVisible: true,
        lastValueVisible: true,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      },
      0,
    );

    const volume = chart.addSeries(
      HistogramSeries,
      {
        priceScaleId: '',
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: { type: 'volume' },
      },
      0,
    );
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    const macdGreen = chart.addSeries(
      LineSeries,
      {
        color: BULL,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      },
      1,
    );
    const macdRed = chart.addSeries(
      LineSeries,
      {
        color: BEAR,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      },
      1,
    );
    const macdSignal = chart.addSeries(
      LineSeries,
      {
        color: SIG,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      },
      1,
    );
    macdGreen.createPriceLine({
      price: 0,
      color: SIG,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
      title: '',
    });

    const extremeGreen = chart.addSeries(
      LineSeries,
      {
        color: BULL,
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 2.5,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      },
      1,
    );
    const extremeRed = chart.addSeries(
      LineSeries,
      {
        color: BEAR,
        lineVisible: false,
        pointMarkersVisible: true,
        pointMarkersRadius: 2.5,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      },
      1,
    );

    const markers = createSeriesMarkers(candles, []);

    chart.priceScale('right', 0).applyOptions({
      borderColor: HAIRLINE,
      scaleMargins: { top: 0.1, bottom: 0.24 },
    });
    chart.priceScale('right', 1).applyOptions({
      borderColor: HAIRLINE,
      scaleMargins: { top: 0.18, bottom: 0.12 },
    });

    const panes = chart.panes();
    panes[0]?.setStretchFactor(7);
    panes[1]?.setStretchFactor(3);

    bundleRef.current = {
      candles,
      volume,
      macdGreen,
      macdRed,
      macdSignal,
      extremeGreen,
      extremeRed,
      markers,
    };
    chartRef.current = chart;

    // The library pans and zooms natively across the whole series, so this
    // handler only tracks whether the operator is following the live edge.
    // It deliberately sets nothing: setVisibleLogicalRange applies on the
    // next animation frame, so a range set made here would fire this
    // handler again a frame later and feed back into itself — that loop
    // was the jump. (The old 200-bar window had the same problem: sliding
    // it while shifting the range pushed the view past the data into empty
    // space, and the clamp put it back in the margin, so it shifted again.)
    const handleRange = (range: LogicalRange | null) => {
      if (!range || internalRef.current) return;
      // The operator panned or zoomed by hand: a manual price fit from an
      // inspected trade must not pin the axis afterwards — unless the
      // operator deliberately panned the price, which sticks until reset.
      if (!pricePannedRef.current) resumeAutoScale();
      const current = dataRef.current;
      if (!current) return;
      const { start, end } = windowRef.current;
      const length = end - start;
      if (length <= 0) return;

      // Following means pinned at the edge (anchor: length+2). Any real pan
      // back stops it — the old length-10 slack let the 1s scroll effect
      // yank the view back to the edge while the operator was dragging.
      // Once follow itself placed the edge (lastFollowToRef), any pan away
      // from that exact point stops follow, however small.
      followRef.current =
        lastFollowToRef.current !== null && range.to < lastFollowToRef.current - 0.5
          ? false
          : range.to >= length - 2;
      // The button mirrors the follow decision: hiding it while follow is
      // off would strand the operator with no way back to the live edge.
      setFollowing(followRef.current && start + range.to >= current.bars - 1.5);
    };

    const handleCrosshair = (param: { point?: unknown; time?: unknown; logical?: number | null }) => {
      if (!param.point || param.time === undefined || param.logical === null || param.logical === undefined) {
        setHoveredBar(null);
        return;
      }
      const current = dataRef.current;
      if (!current) return;
      const { start, end } = windowRef.current;
      const local = Math.round(Number(param.logical));
      if (local < 0 || local >= end - start) {
        setHoveredBar(null);
        return;
      }
      setHoveredBar(clamp(start + local, 0, current.bars - 1));
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRange);
    chart.timeScale().subscribeSizeChange(updateOverlayGeometry);

    // Vertical mouse drag pans the price scale: the library has no vertical
    // mouse pan (touch is covered by vertTouchDrag). Content follows the
    // pointer — drag up, candles move up. Touch pointers are left to the
    // library so the price is never shifted twice. A vertical drag pins
    // the price view (auto-scale off) until a double-tap resets it.
    let priceDrag: { startY: number; from: number; to: number } | null = null;
    const priceScale = chart.priceScale('right');
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      const rect = container.getBoundingClientRect();
      const paneHeight = chart.panes()[0]?.getHeight() ?? 0;
      if (event.clientY - rect.top > paneHeight) return;
      const range = priceScale.getVisibleRange();
      if (!range) return;
      priceDrag = { startY: event.clientY - rect.top, from: range.from, to: range.to };
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!priceDrag || event.pointerType !== 'mouse') return;
      const rect = container.getBoundingClientRect();
      const currentY = event.clientY - rect.top;
      const dy = currentY - priceDrag.startY;
      if (Math.abs(dy) < 4) return;
      const anchor = candles.coordinateToPrice(priceDrag.startY);
      const now = candles.coordinateToPrice(currentY);
      if (anchor === null || now === null) return;
      const shift = anchor - now;
      if (!Number.isFinite(shift) || shift === 0) return;
      priceScale.setAutoScale(false);
      pricePannedRef.current = true;
      priceScale.setVisibleRange({ from: priceDrag.from + shift, to: priceDrag.to + shift });
    };
    const onPointerUp = () => {
      priceDrag = null;
    };
    const onDoubleClick = () => {
      pricePannedRef.current = false;
      resumeAutoScale();
      followToEdge();
    };
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointercancel', onPointerUp);
    container.addEventListener('dblclick', onDoubleClick);

    updateOverlayGeometry();
    const observer = new ResizeObserver(() => {
      updateOverlayGeometry();
    });
    observer.observe(container);

    return () => {
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointercancel', onPointerUp);
      container.removeEventListener('dblclick', onDoubleClick);
      observer.disconnect();
      chart.timeScale().unsubscribeSizeChange(updateOverlayGeometry);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRange);
      chart.unsubscribeCrosshairMove(handleCrosshair);
      bundleRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, [applyWindow, updateOverlayGeometry, resumeAutoScale]);

  // Rebuild the visible window when the series identity changes
  // (timeframe/options). Live ticks do not rebuild: they update in place
  // through the effect below, so a pan or zoom survives new candles.
  useEffect(() => {
    const current = dataRef.current;
    if (!current) return;
    dataRef.current = current;
    resumeAutoScale();
    pricePannedRef.current = false;
    setHoveredBar(null);

    const end = current.bars;
    const start = 0;
    applyWindow(start, end, { visibleBars: Math.min(VISIBLE_BARS, end - start) });
    followRef.current = true;
    setFollowing(true);
    const last = end - 1;
    lastAppliedRef.current =
      last >= 0
        ? {
            time: current.time[last] ?? 0,
            open: current.open[last] ?? 0,
            high: current.high[last] ?? 0,
            low: current.low[last] ?? 0,
            close: current.close[last] ?? 0,
            volume: current.volume[last] ?? 0,
          }
        : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshotKey, applyWindow, resumeAutoScale]);

  // Incremental live update: a new bar appends, a tick on the forming bar
  // updates it in place. Nothing here rebuilds the window.
  useEffect(() => {
    if (liveSeq === 0) return;
    const bundle = bundleRef.current;
    const current = dataRef.current;
    if (!bundle || !current || current.bars === 0) return;

    const last = current.bars - 1;
    const bar = {
      time: current.time[last] ?? 0,
      open: current.open[last] ?? 0,
      high: current.high[last] ?? 0,
      low: current.low[last] ?? 0,
      close: current.close[last] ?? 0,
      volume: current.volume[last] ?? 0,
    };
    const previous = lastAppliedRef.current;
    if (
      previous &&
      previous.time === bar.time &&
      previous.open === bar.open &&
      previous.high === bar.high &&
      previous.low === bar.low &&
      previous.close === bar.close &&
      previous.volume === bar.volume
    ) {
      return;
    }

    if (!previous || bar.time > previous.time) {
      // First sight of a new bar: sample the exchange/local clock offset the
      // countdown needs (bar times are exchange time, Date.now is local).
      exchangeOffsetRef.current = bar.time - Date.now() / 1000;
      // A new minute opened: append it (window bookkeeping included) and
      // follow the live edge when the operator has not panned away. While
      // following, the price axis tracks the market again: a manual fit
      // from an inspected trade must not pin it while new bars arrive.
      if (previous && bar.time > previous.time) {
        appendBar(last);
        if (followRef.current) {
          // A hand-panned price view sticks: only resume auto-scale when
          // the operator never panned the price.
          if (!pricePannedRef.current) resumeAutoScale();
          followToEdge();
        }
      }
    } else if (bar.time === previous.time) {
      // Same forming bar, new tick: repaint it and refresh markers, since
      // a signal can appear or vanish on the forming bar.
      const time = bar.time as UTCTimestamp;
      bundle.candles.update({
        time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      });
      bundle.volume.update({
        time,
        value: bar.volume,
        color: bar.close >= bar.open ? BULL_VOLUME : BEAR_VOLUME,
      });
      appendMacd(last);
      updateMarkers(windowRef.current.start, windowRef.current.end);
    }
    lastAppliedRef.current = bar;
  }, [liveSeq, appendBar, appendMacd, followToEdge, resumeAutoScale, updateMarkers]);

  // Rail click / jump-to-signal focus: pan to the entry bar and fit the
  // price axis so the whole plan (SL..TP) is visible. `data` is read from
  // the ref: live ticks must not re-centre the chart on the focused trade.
  useEffect(() => {
    if (!focusToken || focusBar === null) return;
    const current = dataRef.current;
    if (!current) return;
    const signals = current.signals;
    const index = lowerBoundSignalBar(signals, focusBar);
    if (index >= signals.count || (signals.barIndex[index] ?? -1) !== focusBar) return;
    const stopLoss = signals.stopLoss[index] ?? 0;
    const takeProfit = signals.takeProfit[index] ?? 0;
    if (!Number.isFinite(stopLoss) || !Number.isFinite(takeProfit)) return;
    centerOnBar(focusBar, () => fitPriceToTrade(stopLoss, takeProfit));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusToken, focusBar, centerOnBar, fitPriceToTrade]);

  // Draw the focused signal's trade plan on the price chart: entry, target
  // and stop as dashed horizontal lines. The lines live on the candle
  // series, so they survive window rebuilds until another signal is picked
  // (or the analysis changes and the bar no longer exists).
  // The plan is re-derived from the live snapshot on every tick: ATR(14)
  // moves with the forming bar, so SL/TP drift until the bar closes — the
  // lines follow. (The WIN/LOSS/OPEN status in the top-left header is the
  // one live status readout; the line titles stay neutral labels.)
  const updateTradeLines = useCallback(() => {
    const bundle = bundleRef.current;
    const current = dataRef.current;
    if (!bundle || !current) return;

    let entry = Number.NaN;
    let stopLoss = Number.NaN;
    let takeProfit = Number.NaN;
    if (focusBar !== null) {
      const signals = current.signals;
      const index = lowerBoundSignalBar(signals, focusBar);
      if (index < signals.count && (signals.barIndex[index] ?? -1) === focusBar) {
        entry = signals.price[index] ?? Number.NaN;
        stopLoss = signals.stopLoss[index] ?? Number.NaN;
        takeProfit = signals.takeProfit[index] ?? Number.NaN;
      }
    }
    if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || !Number.isFinite(takeProfit)) {
      for (const line of tradeLinesRef.current) bundle.candles.removePriceLine(line);
      tradeLinesRef.current = [];
      return;
    }

    if (tradeLinesRef.current.length === 0) {
      const dashed = { lineWidth: 1 as const, lineStyle: LineStyle.Dashed, axisLabelVisible: true };
      tradeLinesRef.current = [
        bundle.candles.createPriceLine({
          price: entry,
          color: ACCENT,
          title: `Entry ${formatPrice(entry)}`,
          ...dashed,
        }),
        bundle.candles.createPriceLine({
          price: takeProfit,
          color: BULL,
          title: `TP ${formatPrice(takeProfit)}`,
          ...dashed,
        }),
        bundle.candles.createPriceLine({
          price: stopLoss,
          color: BEAR,
          title: `SL ${formatPrice(stopLoss)}`,
          ...dashed,
        }),
      ];
      return;
    }

    const lines = tradeLinesRef.current;
    lines[0]?.applyOptions({ price: entry, title: `Entry ${formatPrice(entry)}` });
    lines[1]?.applyOptions({ price: takeProfit, title: `TP ${formatPrice(takeProfit)}` });
    lines[2]?.applyOptions({ price: stopLoss, title: `SL ${formatPrice(stopLoss)}` });
  }, [focusBar]);

  useEffect(() => {
    updateTradeLines();
  }, [updateTradeLines, liveSeq, snapshotKey]);

  // Bar-close countdown (Wickline's Countdown primitive, as a legend chip).
  // Clock the offset off the feed heartbeat: lastTick is exchange-event time,
  // so lastTick + age is exchange "now" when the server saw it — sampling on
  // every heartbeat keeps the countdown honest within seconds of load,
  // instead of waiting for the next bar boundary (up to 5 min on 5m).
  useEffect(() => {
    if (liveStatus?.lastTick != null && liveStatus.lastTickAgeMs != null) {
      exchangeOffsetRef.current =
        liveStatus.lastTick + liveStatus.lastTickAgeMs / 1000 - Date.now() / 1000;
    }
  }, [liveStatus]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Continuous timeline scroll while following the live edge: between bars
  // the axis otherwise sits pinned until the next bar lands (up to 15 min on
  // 15m), which reads as a frozen chart. Advance the visible range by the
  // elapsed fraction of the forming bar each tick; at the boundary the new
  // bar's reset fraction lands exactly where the old bar's ~1.0 left off.
  useEffect(() => {
    if (!followRef.current) return;
    const chart = chartRef.current;
    const current = dataRef.current;
    if (!chart || !current || current.bars === 0) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    // Operator panned away from where follow last placed the edge: stop
    // following for good (until «go to latest») instead of snapping back.
    // Tracking our own last set-point matters: an anchor based on bar count
    // alone let small pans (≤2 bars) slip under it and get yanked back.
    // Checked before the clock offset: that offset is sampled from the
    // first heartbeat/bar, and follow must stop even before it exists.
    const lastSetTo = lastFollowToRef.current;
    if (lastSetTo !== null && range.to < lastSetTo - 0.5) {
      // Keep lastFollowToRef as a tombstone: handleRange must not re-enable
      // follow for later small pans still near the old edge.
      followRef.current = false;
      setFollowing(false);
      return;
    }
    const offset = exchangeOffsetRef.current;
    if (offset === null) return;
    const duration = TIMEFRAME_SECONDS[current.timeframe];
    const barStart = current.time[current.bars - 1] ?? 0;
    const exchangeNow = nowMs / 1000 + offset;
    const progress = clamp((exchangeNow - barStart) / duration, 0, 1);
    const desiredTo = current.bars - 1 + progress + 3;
    lastFollowToRef.current = desiredTo;
    const shift = desiredTo - range.to;
    if (Math.abs(shift) < 0.001) return;
    internalRef.current = true;
    chart.timeScale().setVisibleLogicalRange({ from: range.from + shift, to: range.to + shift });
    internalRef.current = false;
  }, [nowMs]);

  const goToLatest = useCallback(() => {
    followRef.current = true;
    setFollowing(true);
    resumeAutoScale();
    followToEdge();
  }, [followToEdge, resumeAutoScale]);

  const remainingSec = barRemaining(
    data.time[data.bars - 1] ?? 0,
    TIMEFRAME_SECONDS[data.timeframe],
    nowMs,
    exchangeOffsetRef.current,
  );

  const open = data.open[displayBar] ?? 0;
  const high = data.high[displayBar] ?? 0;
  const low = data.low[displayBar] ?? 0;
  const close = data.close[displayBar] ?? 0;
  const previousClose = displayBar > 0 ? (data.close[displayBar - 1] ?? close) : close;
  const change = close - previousClose;
  const changePercent = previousClose === 0 ? 0 : (change / previousClose) * 100;
  const volume = data.volume[displayBar] ?? 0;
  const macd = data.macd[displayBar] ?? Number.NaN;
  const signal = data.signal[displayBar] ?? Number.NaN;
  const macdGreen = Number.isFinite(macd) && Number.isFinite(signal) && macd >= signal;
  const displayTime = data.time[displayBar] ?? 0;

  // The trade plan of the signal picked from the feed (null until one is picked).
  let focusedTrade: {
    buy: boolean;
    price: number;
    stopLoss: number;
    takeProfit: number;
    status: string;
    tone: 'text-bull' | 'text-bear' | 'text-faint';
  } | null = null;
  if (focusBar !== null) {
    const signals = data.signals;
    const index = lowerBoundSignalBar(signals, focusBar);
    if (index < signals.count && (signals.barIndex[index] ?? -1) === focusBar) {
      const resolveBar = signals.resolveBar[index] ?? -1;
      const resolved = resolveBar !== -1 && resolveBar <= activeBar;
      const won = resolved && (signals.outcome[index] ?? 0) === 1;
      focusedTrade = {
        buy: signals.action[index] === 1,
        price: signals.price[index] ?? 0,
        stopLoss: signals.stopLoss[index] ?? 0,
        takeProfit: signals.takeProfit[index] ?? 0,
        status: resolved ? (won ? `WIN +${data.plan.targetR.toFixed(1)}R` : 'LOSS −1.0R') : 'OPEN',
        tone: resolved ? (won ? 'text-bull' : 'text-bear') : 'text-faint',
      };
    }
  }

  return (
    <div className="chart-shell relative h-full w-full overflow-hidden bg-canvas">
      <div
        ref={containerRef}
        className="absolute inset-0"
        role="img"
        aria-label={`${pairLabel} ${data.timeframe} price and MACD chart. Latest close ${formatPrice(close)}, ${changePercent.toFixed(2)} percent this bar.`}
      />

      <div className="chart-legend pointer-events-none absolute left-3 top-1.5 z-10 select-none">
        <div className="flex items-baseline gap-2">
          <span className="font-semibold text-ink" style={{ fontSize: 15 }}>
            {pairLabel}
          </span>
          <span className="numeric text-micro text-muted">{data.timeframe}</span>
          <span className="numeric text-micro text-faint">{formatDate(displayTime)}</span>
          <span className="numeric text-micro text-muted">{formatTime(displayTime)} UTC</span>
        </div>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="numeric text-body font-medium text-ink">{formatPrice(close)}</span>
          <span className={`numeric text-label ${change >= 0 ? 'text-bull' : 'text-bear'}`}>
            {formatSignedPrice(change)} ({change >= 0 ? '+' : ''}
            {changePercent.toFixed(2)}%)
          </span>
        </div>
        <div className="numeric mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-micro text-muted">
          <span>
            O <span className="text-ink">{formatPrice(open)}</span>
          </span>
          <span>
            H <span className="text-ink">{formatPrice(high)}</span>
          </span>
          <span>
            L <span className="text-ink">{formatPrice(low)}</span>
          </span>
          <span>
            C <span className={close >= open ? 'text-bull' : 'text-bear'}>{formatPrice(close)}</span>
          </span>
          <span>
            V <span className="text-ink">{volume.toFixed(4)}</span>
          </span>
          {remainingSec !== null && (
            <span
              className={`font-medium ${
                (data.close[activeBar] ?? 0) >= (data.open[activeBar] ?? 0)
                  ? 'text-bull'
                  : 'text-bear'
              }`}
              title="Time until the current bar closes"
            >
              {formatRemaining(remainingSec)}
            </span>
          )}
        </div>
        {focusedTrade && (
          <div className="numeric mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-micro text-muted">
            <span className={`font-medium ${focusedTrade.buy ? 'text-bull' : 'text-bear'}`}>
              {focusedTrade.buy ? 'BUY' : 'SELL'}
            </span>
            <span>
              Entry <span className="text-ink">{formatPrice(focusedTrade.price)}</span>
            </span>
            <span>
              SL <span className="text-bear">{formatPrice(focusedTrade.stopLoss)}</span>
            </span>
            <span>
              TP <span className="text-bull">{formatPrice(focusedTrade.takeProfit)}</span>
            </span>
            <span className={`font-medium ${focusedTrade.tone}`}>{focusedTrade.status}</span>
          </div>
        )}
      </div>

      <div
        ref={macdOverlayRef}
        className="chart-legend pointer-events-none absolute left-3 z-10 select-none"
        style={{ top: 0 }}
      >
        <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="section-label">
            MACD {data.options.fastLength} {data.options.slowLength} {data.options.signalLength}
          </span>
          <span
            className={`numeric text-label ${
              !Number.isFinite(macd) ? 'text-faint' : macdGreen ? 'text-bull' : 'text-bear'
            }`}
          >
            {Number.isFinite(macd) ? formatMacd(macd) : '—'}
          </span>
          <span className="numeric text-micro text-muted">
            SIG <span className="text-ink">{Number.isFinite(signal) ? formatMacd(signal) : '—'}</span>
          </span>
          <span className="numeric text-micro text-muted">
            Δ{' '}
            <span className="text-ink">
              {Number.isFinite(macd) && Number.isFinite(signal)
                ? formatMacd(macd - signal)
                : '—'}
            </span>
          </span>
        </div>
      </div>

      {!following && (
        <button
          type="button"
          className="to-latest"
          style={{ right: 76, bottom: 38 }}
          onClick={goToLatest}
          title="Go to latest candle"
          aria-label="Go to latest candle"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <path
              d="M6 7l5 5-5 5M12 7l5 5-5 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
