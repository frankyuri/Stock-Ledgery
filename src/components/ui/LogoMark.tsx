interface Props {
  className?: string;
}

/** 五道刻度：逐日加高，最後一道是今天。 */
export function LogoMark({ className = 'h-8 w-8' }: Props) {
  return (
    <svg
      viewBox="0 0 32 32"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Stocktify Logo"
    >
      <rect width="32" height="32" rx="9" fill="#1238b4" />
      <g fill="#ffffff">
        <rect x="6.5" y="18" width="2.6" height="6" rx="1.3" opacity="0.5" />
        <rect x="10.6" y="15.5" width="2.6" height="8.5" rx="1.3" opacity="0.65" />
        <rect x="14.7" y="16.5" width="2.6" height="7.5" rx="1.3" opacity="0.8" />
        <rect x="18.8" y="12" width="2.6" height="12" rx="1.3" />
      </g>
      <rect x="22.9" y="8" width="2.6" height="16" rx="1.3" fill="#ff6a3d" />
    </svg>
  );
}
