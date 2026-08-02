type LogoProps = {
  size?: "sm" | "lg";
  className?: string;
};

export function Logo({ size = "lg", className = "" }: LogoProps) {
  const isLarge = size === "lg";
  const iconPx = isLarge ? 56 : 28;

  return (
    <div className={`logo ${isLarge ? "logo-lg" : "logo-sm"} ${className}`.trim()} aria-label="Shield">
      <svg
        className="logo-mark"
        width={iconPx}
        height={iconPx}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M32 4C32 4 12 10 12 10V30.5C12 45.2 21.4 56.4 32 60C42.6 56.4 52 45.2 52 30.5V10C52 10 32 4 32 4Z"
          fill="url(#shieldFill)"
          stroke="url(#shieldStroke)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <text
          x="32"
          y="38"
          textAnchor="middle"
          fontFamily="var(--font-display), Georgia, serif"
          fontSize="26"
          fontWeight="600"
          fill="#04241a"
        >
          $
        </text>
        <defs>
          <linearGradient id="shieldFill" x1="12" y1="4" x2="52" y2="60" gradientUnits="userSpaceOnUse">
            <stop stopColor="#2ae8a8" />
            <stop offset="1" stopColor="#00dd94" />
          </linearGradient>
          <linearGradient id="shieldStroke" x1="12" y1="4" x2="52" y2="60" gradientUnits="userSpaceOnUse">
            <stop stopColor="#7affc8" />
            <stop offset="1" stopColor="#00b87a" />
          </linearGradient>
        </defs>
      </svg>
      <span className="logo-word">Shield</span>
    </div>
  );
}
