"use client";

import { useId } from "react";

type Props = {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
  className?: string;
};

const SHIELD =
  "M32 4L56 14V34C56 50 45.5 61.5 32 68C18.5 61.5 8 50 8 34V14L32 4Z";
const SHIELD_INNER =
  "M32 9.5L51.5 17.2V34C51.5 47.8 42.8 57.6 32 63C21.2 57.6 12.5 47.8 12.5 34V17.2L32 9.5Z";

export function ShieldLogo({ size = "md", showWordmark = true, className = "" }: Props) {
  const uid = useId().replace(/:/g, "");
  const face = `face-${uid}`;
  const rim = `rim-${uid}`;
  const extrude = `extrude-${uid}`;
  const dollarGrad = `dollar-${uid}`;
  const dollarGlow = `dollarGlow-${uid}`;
  const dollarShadow = `dollarShadow-${uid}`;
  const shieldShadow = `shieldShadow-${uid}`;
  const sheen = `sheen-${uid}`;
  const iconPx = size === "lg" ? 72 : size === "sm" ? 30 : 40;

  return (
    <div className={`logo ${size} ${className}`.trim()} aria-label="Shield">
      <svg
        className="logo-mark"
        width={iconPx}
        height={Math.round(iconPx * 1.15)}
        viewBox="0 0 72 80"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Floor contact shadow */}
        <ellipse cx="36" cy="74" rx="18" ry="3.5" fill="#000" opacity="0.28" />

        <g filter={`url(#${shieldShadow})`} transform="translate(4 2)">
          {/* Extruded side / thickness */}
          <path d={SHIELD} transform="translate(2.2 3)" fill={`url(#${extrude})`} />

          {/* Main shield face */}
          <path d={SHIELD} fill={`url(#${face})`} />

          {/* Beveled rim */}
          <path
            d={SHIELD}
            fill="none"
            stroke={`url(#${rim})`}
            strokeWidth="2.4"
            strokeLinejoin="round"
          />

          {/* Inner recess for depth */}
          <path d={SHIELD_INNER} fill="#000" opacity="0.12" />
          <path
            d={SHIELD_INNER}
            fill="none"
            stroke="#0a5c42"
            strokeWidth="0.8"
            strokeOpacity="0.45"
          />

          {/* Specular highlight */}
          <path
            d="M18 20C22 13 32 10.5 44 14.5"
            stroke={`url(#${sheen})`}
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.85"
          />
          <path
            d="M15 28C16.5 22 20 18 24 16"
            stroke="#c8ffe8"
            strokeWidth="1.2"
            strokeLinecap="round"
            opacity="0.4"
          />

          {/* Soft glow behind $ */}
          <ellipse cx="32" cy="35" rx="13" ry="14" fill={`url(#${dollarGlow})`} />

          <text
            x="32"
            y="35"
            textAnchor="middle"
            dominantBaseline="middle"
            fill={`url(#${dollarGrad})`}
            fontSize="32"
            fontWeight="900"
            fontFamily="Georgia, 'Times New Roman', Times, serif"
            filter={`url(#${dollarShadow})`}
            stroke="#02140f"
            strokeWidth="0.5"
            style={{ paintOrder: "stroke fill" }}
          >
            $
          </text>
        </g>

        <defs>
          <linearGradient id={face} x1="14" y1="6" x2="50" y2="64" gradientUnits="userSpaceOnUse">
            <stop stopColor="#7affc8" />
            <stop offset="0.28" stopColor="#00dd94" />
            <stop offset="0.62" stopColor="#00b87a" />
            <stop offset="1" stopColor="#007a52" />
          </linearGradient>
          <linearGradient id={rim} x1="8" y1="4" x2="56" y2="68" gradientUnits="userSpaceOnUse">
            <stop stopColor="#b8ffe0" />
            <stop offset="0.5" stopColor="#00dd94" />
            <stop offset="1" stopColor="#006644" />
          </linearGradient>
          <linearGradient id={extrude} x1="10" y1="10" x2="58" y2="70" gradientUnits="userSpaceOnUse">
            <stop stopColor="#009966" />
            <stop offset="1" stopColor="#003d2a" />
          </linearGradient>
          <linearGradient id={sheen} x1="18" y1="12" x2="46" y2="22" gradientUnits="userSpaceOnUse">
            <stop stopColor="#e8fff5" stopOpacity="0" />
            <stop offset="0.4" stopColor="#e8fff5" stopOpacity="0.95" />
            <stop offset="1" stopColor="#e8fff5" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={dollarGrad} x1="24" y1="18" x2="40" y2="52" gradientUnits="userSpaceOnUse">
            <stop stopColor="#04241a" />
            <stop offset="0.5" stopColor="#02140f" />
            <stop offset="1" stopColor="#010c09" />
          </linearGradient>
          <radialGradient
            id={dollarGlow}
            cx="0"
            cy="0"
            r="1"
            gradientUnits="userSpaceOnUse"
            gradientTransform="translate(32 35) rotate(90) scale(14 13)"
          >
            <stop stopColor="#00dd94" stopOpacity="0.45" />
            <stop offset="1" stopColor="#00dd94" stopOpacity="0" />
          </radialGradient>
          <filter id={shieldShadow} x="-40%" y="-30%" width="190%" height="190%">
            <feDropShadow
              dx="2"
              dy="5"
              stdDeviation="3"
              floodColor="#010c09"
              floodOpacity="0.55"
            />
          </filter>
          <filter id={dollarShadow} x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow
              in="SourceGraphic"
              dx="0.7"
              dy="1.2"
              stdDeviation="0.6"
              floodColor="#02140f"
              floodOpacity="0.55"
              result="drop"
            />
            <feOffset in="SourceAlpha" dx="-0.45" dy="-0.65" result="offLight" />
            <feGaussianBlur in="offLight" stdDeviation="0.3" result="blurLight" />
            <feFlood floodColor="#b8ffe0" floodOpacity="0.35" result="lightColor" />
            <feComposite in="lightColor" in2="blurLight" operator="in" result="highlight" />
            <feMerge>
              <feMergeNode in="drop" />
              <feMergeNode in="highlight" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
      </svg>

      {showWordmark && (
        <span className="logo-wordmark">
          <span className="logo-word">Shield</span>
        </span>
      )}
    </div>
  );
}
