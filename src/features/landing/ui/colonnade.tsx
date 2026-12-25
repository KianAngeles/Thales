import type { ReactNode } from "react";
import styles from "./landing.module.css";

// The footer's scene: the logo's columns at night, with the gold thread running
// through the study objects to the lit one. Same drawing as in
// docs/brand/home-page/prototype.html; a test compares the two. Without motion
// it's a finished picture.

const glow = "home-scene-glow";
const thread =
  "M-20 236 C60 250 110 176 197 190 C290 206 320 268 405 236 C480 208 520 150 610 172 C690 190 700 262 756 236 C820 206 830 150 905 176 C985 204 1020 270 1107 232 C1190 196 1230 178 1317 214 C1400 248 1450 250 1532 208";
const scroll =
  "M100 59C91 45 71 38 43 38C36.04 38.19 29.44 41.62 25.03 46.59C20.61 51.56 18.41 58.16 18.77 64.41C19.14 70.67 22.05 76.52 26.42 80.42C30.79 84.33 36.55 86.26 41.99 85.97C47.42 85.67 52.45 83.16 55.79 79.43C59.13 75.71 60.75 70.82 60.49 66.27C60.23 61.72 58.12 57.56 55.04 54.84C51.96 52.13 47.98 50.87 44.35 51.13C40.71 51.39 37.47 53.14 35.43 55.57C33.38 58 32.54 61.07 32.85 63.77C33.15 66.46 34.57 68.74 36.37 70.06C38.18 71.39 40.34 71.76 42.07 71.36C43.8 70.97 45.09 69.85 45.65 68.64M100 80C95 69 87 62 77.5 59";

// x, y, radius, opacity. Fixed, so the server and the browser draw one sky.
const stars = [
  [663, 204, 1.2, 0.25], [148, 168, 0.8, 0.5], [1193, 8, 1.6, 0.35], [76, 11, 1.2, 0.25],
  [492, 12, 1.2, 0.25], [1158, 16, 0.8, 0.25], [1181, 108, 0.8, 0.35], [95, 101, 0.8, 0.5],
  [858, 19, 0.8, 0.5], [1147, 167, 0.8, 0.25], [1191, 104, 0.8, 0.5], [199, 99, 0.8, 0.25],
  [1267, 29, 1.6, 0.7], [643, 80, 1.2, 0.5], [613, 36, 0.8, 0.35], [167, 105, 1.6, 0.7],
  [703, 144, 1, 0.25], [241, 91, 0.8, 0.5], [311, 199, 1.2, 0.25], [1368, 10, 1.6, 0.5],
  [696, 135, 1.6, 0.7], [1187, 162, 0.8, 0.25], [552, 82, 0.8, 0.25], [1497, 137, 1.6, 0.7],
  [582, 141, 1, 0.25], [945, 57, 1.6, 0.25], [1011, 8, 1, 0.35], [1512, 36, 1.2, 0.7],
  [165, 23, 1.2, 0.5], [280, 168, 1.6, 0.5], [1446, 69, 1, 0.7], [472, 20, 0.8, 0.35],
  [475, 126, 0.8, 0.7], [1206, 25, 1, 0.25], [298, 70, 1, 0.5], [257, 134, 1.6, 0.25],
  [935, 190, 1.6, 0.7], [815, 66, 0.8, 0.7], [1299, 66, 0.8, 0.25], [427, 75, 0.8, 0.5],
  [1230, 8, 0.8, 0.35], [1098, 13, 1, 0.25], [144, 183, 1.6, 0.7], [304, 120, 1, 0.5],
  [971, 16, 1.2, 0.7], [983, 84, 0.8, 0.35], [209, 149, 1, 0.7], [1417, 22, 0.8, 0.35],
  [1081, 58, 1.6, 0.25], [1081, 45, 0.8, 0.5], [1061, 59, 0.8, 0.5], [456, 95, 1.6, 0.5],
  [1303, 32, 0.8, 0.35], [820, 147, 0.8, 0.35], [1060, 86, 0.8, 0.25], [572, 82, 0.8, 0.5],
  [915, 165, 1, 0.5], [164, 31, 0.8, 0.7], [402, 53, 1.2, 0.25], [981, 193, 1, 0.25],
  [1352, 16, 1.2, 0.35], [979, 187, 1.2, 0.5], [177, 163, 1.2, 0.7], [822, 148, 0.8, 0.35],
  [348, 217, 0.8, 0.35], [1209, 191, 0.8, 0.7], [1346, 201, 0.8, 0.35], [43, 4, 0.8, 0.35],
  [888, 215, 0.8, 0.35], [57, 37, 1, 0.35], [1201, 51, 1.6, 0.7], [268, 8, 1, 0.7],
  [1356, 107, 1.6, 0.7], [1027, 17, 0.8, 0.25], [901, 156, 1.6, 0.25], [306, 24, 1.2, 0.25],
  [1139, 9, 1.6, 0.7], [217, 185, 0.8, 0.35], [391, 41, 0.8, 0.7], [1150, 5, 0.8, 0.7],
  [666, 114, 1.6, 0.35], [1418, 42, 1.6, 0.7], [1039, 202, 1.6, 0.5], [1145, 188, 0.8, 0.7],
  [280, 69, 1.2, 0.7], [647, 10, 0.8, 0.7], [149, 30, 1, 0.25], [316, 201, 1, 0.35],
  [518, 185, 1.2, 0.35], [192, 66, 1.2, 0.35], [1367, 171, 0.8, 0.7], [1055, 67, 1.2, 0.35],
  [730, 49, 1, 0.25], [692, 100, 1.2, 0.25], [787, 52, 1.6, 0.5],
];
// The Little Dipper after the pole star, which has its own size and ring.
const dipper = [[1398, 42], [1346, 60], [1300, 86], [1246, 78], [1232, 120], [1290, 130]];
// Lines of the floor: 49 running to the horizon, then y and opacity across.
const floorLines = Array.from({ length: 49 }, (_, line) => ({ top: -60 + 34 * line, bottom: -2844 + 150 * line }));
const floorRows = [[332, 0.22], [342, 0.13], [357, 0.11], [379, 0.1], [408, 0.09]];
const dimColumns = [
  { at: "translate(36 151.5) scale(0.56)", height: 213.3, color: "#3a3a3a" },
  { at: "translate(237 130.2) scale(0.6)", height: 227.3, color: "#4a4a4a" },
  { at: "translate(428 110.9) scale(0.64)", height: 236.5, color: "#626262" },
  { at: "translate(956 110.9) scale(0.64)", height: 236.5, color: "#626262" },
  { at: "translate(1156 130.2) scale(0.6)", height: 227.3, color: "#4a4a4a" },
  { at: "translate(1365 151.5) scale(0.56)", height: 213.3, color: "#3a3a3a" },
];

const tenth = (value: number) => Math.round(value * 10) / 10;
const ribbon = (end: number) => `M92.75 90H107.25V${tenth(end)}L100 ${tenth(end - 8)}L92.75 ${tenth(end)}Z`;

/** `height` is the shafts'. A dim column drops its gold ribbon under the mouse. */
function Column({ at, height, color, lit = false }: { at: string; height: number; color: string; lit?: boolean }) {
  const curl = (
    <path d={scroll} fill="none" stroke={color} strokeWidth="10.5" strokeLinecap="round" strokeLinejoin="round" />
  );

  return (
    <g className={lit ? undefined : styles.column} transform={at}>
      {/* Lets the mouse find the gaps between the shafts too. */}
      <rect x="10" y="30" width="180" height={Math.round(height + 75.7)} fill="transparent" />
      {curl}
      <g transform="matrix(-1 0 0 1 200 0)">{curl}</g>
      {[58.75, 75.75, 113.75, 130.75].map((x) => (
        <rect key={x} x={x} y="93" width="10.5" height={height} rx="5.25" fill={color} />
      ))}
      <rect x="50" y={tenth(height + 96)} width="100" height="6" rx="3" fill={color} />
      <rect x="40" y={tenth(height + 104)} width="120" height="7" rx="3.5" fill={color} />
      {lit ? null : <path d={ribbon(height + 87)} fill="#231f19" />}
      <path className={styles.ribbon} d={ribbon(height + (lit ? 63 : 87))} fill="#e8b975" />
    </g>
  );
}

/** `delay` is negative, so the objects float out of step from the start. */
function Floating({ at, delay, children }: { at: string; delay: string; children: ReactNode }) {
  return (
    <g transform={at}>
      <g className={styles.floating} style={{ animationDelay: delay }}>
        {children}
      </g>
    </g>
  );
}

export function Colonnade() {
  return (
    <svg className={styles.scene} viewBox="0 0 1512 420" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <radialGradient id={glow} cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#d6a96a" stopOpacity="0.34" />
          <stop offset="1" stopColor="#d6a96a" stopOpacity="0" />
        </radialGradient>
      </defs>

      {stars.map(([x, y, r, opacity]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r={r} fill="#ededed" opacity={opacity} />
      ))}
      <path
        d="M1452 34 L1398 42 L1346 60 L1300 86 L1246 78 L1232 120 L1290 130 L1300 86"
        fill="none"
        stroke="#e8b975"
        strokeWidth="1"
        opacity="0.45"
      />
      <circle cx="1452" cy="34" r="3.4" fill="#e8b975" />
      {dipper.map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="2.3" fill="#e8b975" />
      ))}
      <circle className={styles.poleStar} cx="1452" cy="34" r="9" fill="none" stroke="#e8b975" opacity="0.5" />

      <ellipse cx="756" cy="292" rx="430" ry="190" fill={`url(#${glow})`} />
      {floorLines.map(({ top, bottom }) => (
        <path key={top} d={`M${top} 332 L${bottom} 420`} stroke="#ededed" strokeWidth="1" opacity="0.1" />
      ))}
      {floorRows.map(([y, opacity]) => (
        <path key={y} d={`M0 ${y}H1512`} stroke="#ededed" strokeWidth="1" opacity={opacity} />
      ))}

      {dimColumns.map((column) => (
        <Column key={column.at} {...column} />
      ))}
      <path d={thread} fill="none" stroke="#d6a96a" strokeWidth="8" strokeLinecap="round" opacity="0.14" />
      <path d={thread} fill="none" stroke="#e8b975" strokeWidth="2.25" />
      <path
        className={styles.spark}
        d={thread}
        fill="none"
        stroke="#fff3dc"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength="1000"
        strokeDasharray="26 974"
        strokeDashoffset="-486"
      />
      <Column at="translate(658 41.7) scale(0.98)" height={187.3} color="#ededed" lit />

      <Floating at="translate(197 190) rotate(-7) scale(1)" delay="0s">
        <rect x="-34" y="-44" width="68" height="88" rx="4" fill="#f4f4f3" />
        <rect x="-24" y="-33" width="34" height="6" rx="2.5" fill="#222" />
        <rect x="-24" y="-19" width="48" height="5" rx="2.5" fill="#bcbcba" />
        <rect x="-24" y="-9" width="42" height="5" rx="2.5" fill="#bcbcba" />
        <rect x="-24" y="1" width="48" height="8" rx="2.5" fill="#e8b975" />
        <rect x="-24" y="15" width="44" height="5" rx="2.5" fill="#bcbcba" />
        <rect x="-24" y="25" width="30" height="5" rx="2.5" fill="#bcbcba" />
      </Floating>
      <Floating at="translate(393 234) rotate(5) scale(0.92)" delay="-1.6s">
        <rect x="-46" y="-36" width="104" height="64" rx="8" fill="#111" stroke="#3a3a3a" />
        <rect x="-54" y="-28" width="104" height="64" rx="8" fill="#1c1c1c" stroke="#5a5a5a" />
        <rect x="-42" y="-14" width="66" height="6" rx="2.5" fill="#ededed" />
        <rect x="-42" y="-2" width="44" height="6" rx="2.5" fill="#ededed" />
        <rect x="-42" y="18" width="30" height="6" rx="2.5" fill="#e8b975" />
      </Floating>
      <Floating at="translate(608 172) rotate(-4) scale(0.94)" delay="-3.1s">
        <rect x="-52" y="-32" width="104" height="18" rx="5" fill="#171717" stroke="#444" />
        <rect x="-42" y="-25.5" width="50" height="5" rx="2.5" fill="#777" />
        <rect x="-52" y="-9" width="104" height="18" rx="5" fill="#ededed" stroke="#ededed" />
        <rect x="-42" y="-2.5" width="62" height="5" rx="2.5" fill="#222" />
        <rect x="-52" y="14" width="104" height="18" rx="5" fill="#171717" stroke="#444" />
        <rect x="-42" y="20.5" width="40" height="5" rx="2.5" fill="#777" />
        <path d="M32 0l4.5 4.5 8-9" fill="none" stroke="#171717" strokeWidth="2.5" />
      </Floating>
      <Floating at="translate(904 176) rotate(5) scale(0.94)" delay="-2.2s">
        <path d="M-50 -30h100a8 8 0 0 1 8 8v36a8 8 0 0 1-8 8h-74l-14 13v-13h-12a8 8 0 0 1-8-8v-36a8 8 0 0 1 8-8z" fill="#1c1c1c" stroke="#5a5a5a" />
        <rect x="-44" y="-17" width="82" height="5" rx="2.5" fill="#a8a8a8" />
        <rect x="-44" y="-6" width="30" height="5" rx="2.5" fill="#a8a8a8" />
        <rect x="-10" y="-6" width="52" height="5" rx="2.5" fill="#e8b975" />
        <rect x="-44" y="5" width="56" height="5" rx="2.5" fill="#a8a8a8" />
      </Floating>
      <Floating at="translate(1119 230) rotate(-4) scale(0.8)" delay="-4s">
        <rect x="-57" y="-42" width="34" height="38" rx="4" fill="#161616" stroke="#444" />
        <rect x="-51" y="-35" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="-51" y="-27" width="14" height="4" rx="2.5" fill="#555" />
        <rect x="-17" y="-42" width="34" height="38" rx="4" fill="#161616" stroke="#e8b975" />
        <rect x="-11" y="-35" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="-11" y="-18" width="14" height="7" rx="2.5" fill="#e8b975" />
        <rect x="23" y="-42" width="34" height="38" rx="4" fill="#161616" stroke="#444" />
        <rect x="29" y="-35" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="29" y="-27" width="14" height="4" rx="2.5" fill="#555" />
        <rect x="-57" y="2" width="34" height="38" rx="4" fill="#161616" stroke="#e8b975" />
        <rect x="-51" y="9" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="-51" y="26" width="14" height="7" rx="2.5" fill="#e8b975" />
        <rect x="-17" y="2" width="34" height="38" rx="4" fill="#161616" stroke="#444" />
        <rect x="-11" y="9" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="-11" y="17" width="14" height="4" rx="2.5" fill="#555" />
        <rect x="23" y="2" width="34" height="38" rx="4" fill="#161616" stroke="#e8b975" />
        <rect x="29" y="9" width="20" height="4" rx="2.5" fill="#888" />
        <rect x="29" y="26" width="14" height="7" rx="2.5" fill="#e8b975" />
      </Floating>
      <Floating at="translate(1317 214) rotate(6) scale(1)" delay="-0.8s">
        <rect x="-34" y="-17" width="68" height="34" rx="7" fill="#17130c" stroke="#e8b975" strokeWidth="1.5" />
        <text x="0" y="6" textAnchor="middle" fill="#e8b975" className={styles.pageNumber}>p. 8</text>
      </Floating>
    </svg>
  );
}
