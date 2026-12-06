interface IconProps {
  className?: string;
}

export function ChevronDownIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
      <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function PlayIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="currentColor" className={className} aria-hidden="true">
      <path d="M3.5 2.2v7.6L9.6 6 3.5 2.2Z" />
    </svg>
  );
}

export function PauseIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="currentColor" className={className} aria-hidden="true">
      <rect x="3" y="2.2" width="2.1" height="7.6" />
      <rect x="6.9" y="2.2" width="2.1" height="7.6" />
    </svg>
  );
}

export function StepIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="currentColor" className={className} aria-hidden="true">
      <path d="M2.8 2.6v6.8L8 6 2.8 2.6Z" />
      <rect x="8.6" y="2.6" width="1.4" height="6.8" />
    </svg>
  );
}

export function BellIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
      <path
        d="M3 5.2a3 3 0 0 1 6 0c0 2 .7 2.7 1 3H2c.3-.3 1-1 1-3Z"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path d="M5 10.2h2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

export function VolumeIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.2 7.6v1.6M5 5.2v4M7.8 3.2v6M10.4 6v2.8"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TargetIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
      <circle cx="6" cy="6" r="4.2" stroke="currentColor" strokeWidth="1" />
      <circle cx="6" cy="6" r="1.2" fill="currentColor" />
    </svg>
  );
}

export function CloseIcon({ className = 'size-3' }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
      <path d="m3 3 6 6M9 3 3 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}
