/**
 * The assistant's Christmas hat: a red Santa hat with a plush fur band and a pom-pom, tilted to the right, drawn as inline SVG
 * and shaded softly so it looks a little 3D (smooth gradients, blurred folds, a soft shadow on what it sits on). It is an overlay
 * for the nearest positioned ancestor — the mark's tile, or the face it sits on — placed absolutely, so it takes no room and
 * moves nothing, and it ignores the pointer. It sticks out above and to the right of what it sits on: no container in between
 * may clip it. Only there in the season (src/shared/seasonal.js).
 */
'use client';

import { useId } from 'react';
import { useChristmasSeason } from '@/shared/useChristmasSeason';

// the drawing's own box
const WIDTH = 108;
const HEIGHT = 66;
// below this width (px) of what the hat sits on the blurred layers are left out: at that size they only turn to mush
const SOFT_FROM = 32;

const BODY = 'M 8 53 C 10 35 32 13 58 6 C 76 1 92 13 99 31 C 102 37 103 41 103 45 C 96 44 90 48 88 55 Z';
const BAND = { x: 1, y: 40, width: 95, height: 23, rx: 11.5 };
const POM = { x: 102.5, y: 51, r: 9.8 };

/**
 * `size`: width in px of what the hat sits on (a tile, or the face). `sink`: how far its fur band overlaps that, from its
 * top edge. The hat is as wide as `size`, leans a bit to the right, and its pom-pom hangs off the right side.
 */
export default function SantaHat({ size, sink = size * 0.2 }) {
  const season = useChristmasSeason();
  // ids must be unique per hat: several are on the page, and a gradient in a hidden one (the closed sidebar) would not paint
  const id = useId().replace(/[^\w-]/g, '');
  if (!season) return null;

  const width = size * 1.02;
  const height = (width * HEIGHT) / WIDTH;
  const soft = size >= SOFT_FROM;
  const ref = name => `${id}-${name}`;
  const url = name => `url(#${ref(name)})`;
  const shadow = soft
    ? `drop-shadow(0 ${(size * 0.022).toFixed(2)}px ${(size * 0.05).toFixed(2)}px rgb(15 23 42 / 0.28))`
    : 'drop-shadow(0 0.6px 0.8px rgb(15 23 42 / 0.28))';

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={width}
      height={height}
      aria-hidden="true"
      className="pointer-events-none absolute overflow-visible"
      style={{ left: size * 0.05, top: sink - height, filter: shadow }}
    >
      <defs>
        {/* the cloth: lit from the upper left, deeper crimson on the right and at the back */}
        <linearGradient id={ref('body')} x1="0.05" y1="0.02" x2="0.9" y2="0.9">
          <stop offset="0" stopColor="#f65b50" />
          <stop offset="0.4" stopColor="#e2343b" />
          <stop offset="0.78" stopColor="#c11c2f" />
          <stop offset="1" stopColor="#98122a" />
        </linearGradient>
        <radialGradient id={ref('sheen')} gradientUnits="userSpaceOnUse" cx="36" cy="20" r="36">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.32" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={ref('back')} gradientUnits="userSpaceOnUse" cx="106" cy="26" r="50">
          <stop offset="0" stopColor="#4a0512" stopOpacity="0.5" />
          <stop offset="0.6" stopColor="#4a0512" stopOpacity="0.2" />
          <stop offset="1" stopColor="#4a0512" stopOpacity="0" />
        </radialGradient>
        {/* where the cloth runs into the fur it falls into shadow */}
        <linearGradient id={ref('tuck')} gradientUnits="userSpaceOnUse" x1="0" y1="26" x2="0" y2="46">
          <stop offset="0" stopColor="#3d040e" stopOpacity="0" />
          <stop offset="1" stopColor="#3d040e" stopOpacity="0.5" />
        </linearGradient>
        {/* the fur band: a plush tube, white on top, grey-blue underneath and at both ends */}
        <linearGradient id={ref('fur')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#f8f9fd" />
          <stop offset="1" stopColor="#c6d0e4" />
        </linearGradient>
        <linearGradient id={ref('fur-ends')} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#9aa8c4" stopOpacity="0.4" />
          <stop offset="0.14" stopColor="#9aa8c4" stopOpacity="0" />
          <stop offset="0.86" stopColor="#9aa8c4" stopOpacity="0" />
          <stop offset="1" stopColor="#9aa8c4" stopOpacity="0.4" />
        </linearGradient>
        <radialGradient id={ref('fur-lit')} gradientUnits="userSpaceOnUse" cx="32" cy="45" r="34">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={ref('pom')} cx="0.38" cy="0.32" r="0.78">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.5" stopColor="#f7f9fd" />
          <stop offset="0.85" stopColor="#dde4f0" />
          <stop offset="1" stopColor="#b9c4dc" />
        </radialGradient>
        {soft && (
          <>
            <clipPath id={ref('body-clip')}>
              <path d={BODY} />
            </clipPath>
            <filter id={ref('blur-shadow')} x="-20%" y="-80%" width="140%" height="260%">
              <feGaussianBlur stdDeviation="2.4" />
            </filter>
            <filter id={ref('blur-fold')} x="-20%" y="-50%" width="140%" height="200%">
              <feGaussianBlur stdDeviation="4" />
            </filter>
            {/* the fur's edge: a slightly uneven, slightly fuzzy outline, no hard bumps */}
            <filter id={ref('fluff')} x="-6%" y="-30%" width="112%" height="160%">
              <feTurbulence type="fractalNoise" baseFrequency="0.08" numOctaves="2" seed="4" result="noise" />
              <feDisplacementMap
                in="SourceGraphic"
                in2="noise"
                scale="2"
                xChannelSelector="R"
                yChannelSelector="G"
              />
              <feGaussianBlur stdDeviation="0.4" />
            </filter>
            <filter id={ref('blur-halo')} x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="1.3" />
            </filter>
            <filter id={ref('blur-pom')} x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="0.45" />
            </filter>
          </>
        )}
      </defs>

      <g transform="rotate(9 54 46)">
        {/* the hat itself */}
        <path d={BODY} fill={url('body')} />
        <path d={BODY} fill={url('sheen')} />
        <path d={BODY} fill={url('back')} />
        {soft && (
          <g clipPath={url('body-clip')}>
            <path
              d="M 66 4 C 78 18 78 34 70 48"
              stroke="#6d0a18"
              strokeOpacity="0.3"
              strokeWidth="10"
              strokeLinecap="round"
              fill="none"
              filter={url('blur-fold')}
            />
            <path
              d="M 22 40 C 30 29 44 21 58 17"
              stroke="#ffffff"
              strokeOpacity="0.16"
              strokeWidth="6"
              strokeLinecap="round"
              fill="none"
              filter={url('blur-fold')}
            />
          </g>
        )}
        <path d={BODY} fill={url('tuck')} />

        {/* the fur band, with its shadow on whatever is under it */}
        {soft && (
          <rect
            x={BAND.x + 3}
            y={BAND.y + 6}
            width={BAND.width - 4}
            height={BAND.height}
            rx={BAND.rx}
            fill="#0f172a"
            opacity="0.24"
            filter={url('blur-shadow')}
          />
        )}
        <g filter={soft ? url('fluff') : undefined}>
          <rect {...BAND} fill={url('fur')} />
          <rect {...BAND} fill={url('fur-lit')} />
          <rect {...BAND} fill={url('fur-ends')} />
        </g>

        {/* the pom-pom: one round, soft ball */}
        {soft && (
          <circle
            cx={POM.x}
            cy={POM.y}
            r={POM.r + 1.6}
            fill="#ffffff"
            opacity="0.6"
            filter={url('blur-halo')}
          />
        )}
        <circle
          cx={POM.x}
          cy={POM.y}
          r={POM.r}
          fill={url('pom')}
          filter={soft ? url('blur-pom') : undefined}
        />
      </g>
    </svg>
  );
}
