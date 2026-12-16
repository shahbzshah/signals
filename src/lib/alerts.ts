let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  audioContext ??= new Ctor();
  return audioContext;
}

/**
 * Short two-note desk chime built with oscillators; no sound files.
 * BUY rises, SELL falls so the side is audible without looking.
 */
export function playSignalChime(action: 'BUY' | 'SELL', volume = 0.055) {
  const context = getAudioContext();
  if (!context) return;

  if (context.state === 'suspended') void context.resume();

  const now = context.currentTime + 0.01;
  const high = action === 'BUY' ? 1046.5 : 783.99;
  const low = action === 'BUY' ? 783.99 : 1046.5;
  const master = context.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
  master.connect(context.destination);

  const notes = [
    { frequency: high, start: 0, duration: 0.19 },
    { frequency: low, start: 0.135, duration: 0.2 },
  ];

  for (const note of notes) {
    const oscillator = context.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(note.frequency, now + note.start);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, now + note.start);
    envelope.gain.exponentialRampToValueAtTime(1, now + note.start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(now + note.start);
    oscillator.stop(now + note.start + note.duration + 0.02);
  }
}

export function unlockAudio() {
  const context = getAudioContext();
  if (context?.state === 'suspended') void context.resume();
}

/**
 * The Android app injects a native bridge (window.AndroidNotify) because
 * WebView has no Web Notification API. When the bridge is present it is
 * the notification path, and permission is the app's job (it asks for
 * POST_NOTIFICATIONS at launch), so the page treats it as granted.
 */
interface AndroidNotifyBridge {
  signal(title: string, body: string): void;
}

function androidBridge(): AndroidNotifyBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { AndroidNotify?: AndroidNotifyBridge }).AndroidNotify;
  return bridge && typeof bridge.signal === 'function' ? bridge : null;
}

export function inAndroidApp(): boolean {
  return androidBridge() !== null;
}

export function notificationsSupported(): boolean {
  return androidBridge() !== null || (typeof window !== 'undefined' && 'Notification' in window);
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (androidBridge()) return 'granted';
  if (!notificationsSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (androidBridge()) return 'granted';
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

export interface SignalNotification {
  action: 'BUY' | 'SELL';
  symbol?: string;
  timeframe: string;
  price: string;
  time: string;
  trade?: string;
}

export function showSignalNotification(signal: SignalNotification) {
  const title = `${signal.action} · ${signal.symbol ?? 'XAU/USD'} ${signal.timeframe}`;
  const body = `Provisional Point 1 · ${signal.price} · ${signal.time} UTC${
    signal.trade ? ` · ${signal.trade}` : ''
  }`;

  const bridge = androidBridge();
  if (bridge) {
    try {
      bridge.signal(title, body);
    } catch {
      // A dead bridge must never break the alert path.
    }
    return;
  }

  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const notification = new Notification(title, {
      body,
      tag: `xau-pp1-${signal.action}-${signal.time}`,
      silent: true,
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Some browsers throw when notifications are disabled at OS level.
  }
}
