import React from "react";

// Superlightbase brand kit — mark.svg and mark-light.svg.
export function FoldedS({ light = false }) {
  return (
    <g>
      <path
        fill={light ? "#AEC9FF" : "#1337BA"}
        d="M3 23 16 10l15 17h16l14 14-13 13-16-17H17Z"
      />
      <path
        fill={light ? "#FFFFFF" : "#2762FA"}
        d="M3 23 19 7Q21 5 24 5H62L46 21Q44 23 41 23Z"
      />
      <path
        fill={light ? "#E5EFFF" : "#548FFF"}
        d="M61 41 45 57Q43 59 40 59H2l16-16q2-2 5-2Z"
      />
    </g>
  );
}

export default function BrandMark({ size, light }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <FoldedS light={light} />
    </svg>
  );
}
