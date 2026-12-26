/**
 * Magpie Pet 60 FPS Interactive Layered SVG Tiger Cub Rig
 * Features round tiger ears, fluffy cheek tufts, forehead "王" stripes, soft white muzzle,
 * banded wagging tiger tail, 60 FPS cursor-tracking eyes, blinking, ear twitches,
 * interactive glowing mechanical keyboard, waving paws, and all 11 Agent states.
 */
(() => {
  const SVG_NS = "http://www.w3.org/2000/svg";

  const PALETTES = [
    {
      name: "奶糖 · 奶油虎",
      bodyTop: "#fffaf2",
      bodyBot: "#f0e1ce",
      belly: "#ffffff",
      muzzle: "#ffffff",
      earOuter: "#b0896b",
      earRim: "#6b4a35",
      earInner: "#f5b8be",
      stripe: "#8c6246",
      tail: "#c8a384",
      tailStripe: "#7d563c",
      tailTip: "#6b4730",
      paw: "#ffffff",
      pad: "#f2a0ac",
      stroke: "#6b4a35",
      eyeOuter: "#2b7de9",
      eyeInner: "#163d82",
      collar: "#e35656",
      blush: "#ff9ca6",
    },
    {
      name: "云朵 · 白虎",
      bodyTop: "#ffffff",
      bodyBot: "#eaf0f6",
      belly: "#ffffff",
      muzzle: "#ffffff",
      earOuter: "#edf2f7",
      earRim: "#26242b",
      earInner: "#f9b4c2",
      stripe: "#232128",
      tail: "#f2f6fa",
      tailStripe: "#232128",
      tailTip: "#232128",
      paw: "#ffffff",
      pad: "#f59eb0",
      stroke: "#26242b",
      eyeOuter: "#49b8ff",
      eyeInner: "#0b5cc2",
      collar: "#e35656",
      blush: "#ff9eb2",
      brow: "#dce8f4",
    },
    {
      name: "墨影 · 紫墨虎",
      inkWash: true,
      bodyTop: "#504470",
      bodyBot: "#32284c",
      belly: "#f1eef7",
      muzzle: "#f4f1f9",
      earOuter: "#3d325b",
      earRim: "#201836",
      earInner: "#cfaec7",
      stripe: "#d8d3e8",
      tail: "#423760",
      tailStripe: "#d8d3e8",
      tailTip: "#eae7f5",
      paw: "#efecf6",
      pad: "#cc93ad",
      stroke: "#201836",
      eyeOuter: "#eadc52",
      eyeInner: "#99ad22",
      eyeRim: "#1a132c",
      eyeLine: "#efecf8",
      nose: "#8c3846",
      noseStroke: "#571e29",
      collar: "#c94b5b",
      blush: "#b992cc",
      brow: "#efecf8",
      lid: "#4b3f6b",
    },
    {
      name: "柚子 · 金橘虎",
      bodyTop: "#ffbd59",
      bodyBot: "#f08b32",
      belly: "#fff3df",
      muzzle: "#fff8ec",
      earOuter: "#ee8c34",
      earRim: "#753c16",
      earInner: "#f7b5b5",
      stripe: "#8c4314",
      tail: "#f29238",
      tailStripe: "#7d3c13",
      tailTip: "#fff3df",
      paw: "#fff3df",
      pad: "#f2969c",
      stroke: "#753c16",
      eyeOuter: "#6e3b17",
      eyeInner: "#291407",
      collar: "#e05246",
      blush: "#ff8f85",
    },
  ];

  const TONE_COLORS = {
    green: { bg: "#159957", fg: "#ffffff" },
    yellow: { bg: "#f5b938", fg: "#2d1a08" },
    red: { bg: "#cc2d3d", fg: "#ffffff" },
    orange_red: { bg: "#d94b22", fg: "#ffffff" },
    zero: { bg: "#4b5563", fg: "#ffffff" },
    unknown: { bg: "#5b6578", fg: "#ffffff" },
  };

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function hexToRgb(hex) {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function mixHex(c1, c2, t) {
    const a = hexToRgb(c1), b = hexToRgb(c2);
    return `rgb(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))})`;
  }
  function el(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  }
  // Plump Q-version open-shoulder foreleg silhouette: stays chubby in both sitting and
  // raised gestures (wave/cheer/think) with exact mirror symmetry between left (-1) and right (+1).
  function buildArmGeom(sx, sy, px, py, side) {
    const unit = (x, y) => {
      const l = Math.hypot(x, y) || 1;
      return [x / l, y / l];
    };
    const perp = (x, y) => {
      const [ux, uy] = unit(x, y);
      return [-uy, ux];
    };
    const [dux, duy] = unit(px - sx, py - sy);
    const wx = px - dux * 2.0;
    const wy = py - duy * 2.0;
    const raised = wy < sy ? 1 : 0;
    const bow = raised ? 4.2 : 3.2;
    const cx = (sx + wx) / 2 + side * bow;
    const cy = (sy + wy) / 2 + (raised ? 2.4 : 1.0);
    const [n0x, n0y] = perp(cx - sx, cy - sy);
    const [n1x, n1y] = perp(wx - cx, wy - cy);
    const [nmx, nmy] = perp(wx - sx, wy - sy);
    const [u1x, u1y] = unit(wx - cx, wy - cy);
    const ws = raised ? 9.8 : 9.2;
    const wm = raised ? 10.8 : 10.6;
    const wp = raised ? 11.0 : 11.4;
    const p = (x, y) => `${x.toFixed(1)} ${y.toFixed(1)}`;
    const lsx = sx + n0x * ws, lsy = sy + n0y * ws;
    const lcx = cx + nmx * wm, lcy = cy + nmy * wm;
    const lwx = wx + n1x * wp, lwy = wy + n1y * wp;
    const tipx = wx + u1x * wp * 0.72, tipy = wy + u1y * wp * 0.72;
    const rwx = wx - n1x * wp, rwy = wy - n1y * wp;
    const rcx = cx - nmx * wm, rcy = cy - nmy * wm;
    const rsx = sx - n0x * ws, rsy = sy - n0y * ws;
    const path = `M ${p(lsx, lsy)} Q ${p(lcx, lcy)} ${p(lwx, lwy)} Q ${p(tipx, tipy)} ${p(rwx, rwy)} Q ${p(rcx, rcy)} ${p(rsx, rsy)}`;

    // Dynamic tiger stripes anchored parametrically along the arm curve (outer edge inward)
    const qPt = (t) => {
      const mt = 1 - t;
      return [
        mt * mt * sx + 2 * mt * t * cx + t * t * wx,
        mt * mt * sy + 2 * mt * t * cy + t * t * wy,
      ];
    };
    const qTan = (t) => [
      2 * (1 - t) * (cx - sx) + 2 * t * (wx - cx),
      2 * (1 - t) * (cy - sy) + 2 * t * (wy - cy),
    ];
    const makeStripe = (t, w) => {
      const [mx, my] = qPt(t);
      const [tx, ty] = qTan(t);
      let [nx, ny] = perp(tx, ty);
      // Ensure (nx, ny) always points toward the outer side of the body (left: -x, right: +x)
      if (nx * side < 0) { nx = -nx; ny = -ny; }
      const [ux, uy] = unit(tx, ty);
      const x0 = mx + nx * (w + 2.5), y0 = my + ny * (w + 2.5);
      const x1 = mx - nx * (w * 0.35), y1 = my - ny * (w * 0.35);
      const qx = mx + nx * (w * 0.35) - ux * 2.2, qy = my + ny * (w * 0.35) - uy * 2.2;
      return `M ${p(x0, y0)} Q ${p(qx, qy)} ${p(x1, y1)}`;
    };
    const stripes = [makeStripe(0.36, wm), makeStripe(0.65, wp)];
    return { path, stripes };
  }
  function buildArmPath(sx, sy, px, py, side) {
    return buildArmGeom(sx, sy, px, py, side).path;
  }

  function buildRigMarkup(uid) {
    return `
<svg class="cat-rig-svg" viewBox="0 0 220 212" xmlns="http://www.w3.org/2000/svg" aria-label="Magpie Tiger Pet">
  <defs>
    <linearGradient id="${uid}-body" gradientUnits="userSpaceOnUse" x1="0" y1="132" x2="0" y2="196">
      <stop offset="0%" class="g-body-top" stop-color="#ffbd59"/>
      <stop offset="100%" class="g-body-bot" stop-color="#f28e2b"/>
    </linearGradient>
    <linearGradient id="${uid}-head" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" class="g-head-top" stop-color="#ffbd59"/>
      <stop offset="100%" class="g-head-bot" stop-color="#f28e2b"/>
    </linearGradient>
    <radialGradient id="${uid}-eye-l" cx="50%" cy="42%" r="58%">
      <stop offset="0%" class="g-eye-out" stop-color="#854516"/>
      <stop offset="100%" class="g-eye-in" stop-color="#2c1406"/>
    </radialGradient>
    <radialGradient id="${uid}-eye-r" cx="50%" cy="42%" r="58%">
      <stop offset="0%" class="g-eye-out" stop-color="#854516"/>
      <stop offset="100%" class="g-eye-in" stop-color="#2c1406"/>
    </radialGradient>
    <linearGradient id="${uid}-tag-grad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.10"/>
      <stop offset="55%" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0.18"/>
    </linearGradient>
    <clipPath id="${uid}-tag-clip">
      <circle cx="0" cy="14.5" r="15.5"/>
    </clipPath>
    <clipPath id="${uid}-head-clip">
      <path d="M 110 42 C 145 42, 173 66, 174 98 C 175 121, 149 140.5, 110 140.5 C 71 140.5, 45 121, 46 98 C 47 66, 75 42, 110 42 Z"/>
    </clipPath>
    <clipPath id="${uid}-body-clip">
      <path d="M 67 134 C 60 162, 65 193.5, 110 193.5 C 155 193.5, 160 162, 153 134 C 147 117, 73 117, 67 134 Z"/>
    </clipPath>
    <clipPath id="${uid}-haunch-l-clip">
      <path d="M 79 159 C 61 155, 47 165, 45.5 180 C 45 188, 48.5 194, 58 196 L 84 194 C 91 188, 92 167, 79 159 Z"/>
    </clipPath>
    <clipPath id="${uid}-haunch-r-clip">
      <path d="M 141 159 C 159 155, 173 165, 174.5 180 C 175 188, 171.5 194, 162 196 L 136 194 C 129 188, 128 167, 141 159 Z"/>
    </clipPath>
    <clipPath id="${uid}-arm-l-clip">
      <path class="arm-l-clip-shape" d="${buildArmPath(75.5, 131, 94.5, 186.5, -1)} Z"/>
    </clipPath>
    <clipPath id="${uid}-arm-r-clip">
      <path class="arm-r-clip-shape" d="${buildArmPath(144.5, 131, 125.5, 186.5, 1)} Z"/>
    </clipPath>
    <clipPath id="${uid}-qbody-clip">
      <path d="M 96 124 C 118 116, 155 116, 175 128 C 187 136, 187 159, 174 169 C 155 178, 114 178, 95 168 C 83 160, 83 132, 96 124 Z"/>
    </clipPath>
    <clipPath id="${uid}-qleg-clip">
      <rect x="-10.5" y="0" width="21" height="30" rx="9.5"/>
    </clipPath>
    <filter id="${uid}-soft-shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.4" flood-color="#26170c" flood-opacity="0.18"/>
    </filter>
    <!-- Symmetric plump three-toed tiger paw (shared by front paws, hind paws & sleep paws) -->
    <path id="${uid}-paw" d="M 0 -10 C 7.6 -10, 12.8 -5.4, 13.0 2.0 C 13.1 6.8, 10.6 9.8, 7.8 9.8 C 6.2 9.8, 5.1 9.3, 4.5 8.4 C 3.6 9.8, 2.0 10.2, 0 10.2 C -2.0 10.2, -3.6 9.8, -4.5 8.4 C -5.1 9.3, -6.2 9.8, -7.8 9.8 C -10.6 9.8, -13.1 6.8, -13.0 2.0 C -12.8 -5.4, -7.6 -10, 0 -10 Z"/>
  </defs>

  <!-- Ground shadow -->
  <ellipse class="cat-shadow" cx="110" cy="197" rx="64" ry="9.5" fill="rgba(26, 36, 30, 0.16)"/>

  <g class="cat-root">
    <!-- Animated banded tiger tail -->
    <g class="cat-tail-group">
      <path class="cat-tail-outline" d="M 152 174 Q 191 162 186 123" fill="none" stroke="#6b3716" stroke-width="21" stroke-linecap="round"/>
      <path class="cat-tail-fill" d="M 152 174 Q 191 162 186 123" fill="none" stroke="#f59b38" stroke-width="15" stroke-linecap="round"/>
      <path class="cat-tail-bands" d="M 152 174 Q 191 162 186 123" fill="none" stroke="#6d3412" stroke-width="15" stroke-dasharray="5.8 10" stroke-dashoffset="4" stroke-linecap="butt"/>
      <circle class="cat-tail-tip" cx="186" cy="123" r="7.5" fill="#fff3df"/>
    </g>

    <!-- Quadruped Side-View Walking Body, Tail & 4 Grounded Legs (shown ONLY during "walk" state) -->
    <g class="cat-quad-walk" opacity="0">
      <!-- Trailing banded tiger tail -->
      <g class="quad-tail-group">
        <path class="quad-tail-outline" d="M 176 140 Q 204 134 202 98" fill="none" stroke="#6b3716" stroke-width="19" stroke-linecap="round"/>
        <path class="quad-tail-fill" d="M 176 140 Q 204 134 202 98" fill="none" stroke="#f59b38" stroke-width="13.5" stroke-linecap="round"/>
        <path class="quad-tail-bands" d="M 176 140 Q 204 134 202 98" fill="none" stroke="#6d3412" stroke-width="13.5" stroke-dasharray="5.8 9.6" stroke-dashoffset="3" stroke-linecap="butt"/>
        <circle class="quad-tail-tip" cx="202" cy="98" r="6.8" fill="#fff3df"/>
      </g>

      <!-- Far-side legs (behind torso, subtle depth tint) -->
      <g class="quad-leg-fr" transform="translate(116, 158)">
        <rect class="quad-leg-shape" x="-10.5" y="0" width="21" height="30" rx="9.5" fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="quad-leg-stripes" clip-path="url(#${uid}-qleg-clip)" fill="none" stroke="#6d3412" stroke-width="4.2" stroke-linecap="round">
          <path d="M -11 10 Q 0 12.5 11 10"/>
          <path d="M -11 19 Q 0 21.5 11 19"/>
        </g>
        <rect x="-10.5" y="0" width="21" height="30" rx="9.5" fill="#000000" opacity="0.08"/>
        <g transform="translate(-1.5, 29) scale(0.92, 0.88)">
          <use class="quad-paw-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.0" stroke-linejoin="round"/>
          <g class="quad-toes" fill="none" stroke="#6b3716" stroke-width="2.2" stroke-linecap="round" opacity="0.92">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>
      <g class="quad-leg-hr" transform="translate(166, 158)">
        <rect class="quad-leg-shape" x="-10.5" y="0" width="21" height="30" rx="9.5" fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="quad-leg-stripes" clip-path="url(#${uid}-qleg-clip)" fill="none" stroke="#6d3412" stroke-width="4.2" stroke-linecap="round">
          <path d="M -11 10 Q 0 12.5 11 10"/>
          <path d="M -11 19 Q 0 21.5 11 19"/>
        </g>
        <rect x="-10.5" y="0" width="21" height="30" rx="9.5" fill="#000000" opacity="0.08"/>
        <g transform="translate(-1.5, 29) scale(0.92, 0.88)">
          <use class="quad-paw-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.0" stroke-linejoin="round"/>
          <g class="quad-toes" fill="none" stroke="#6b3716" stroke-width="2.2" stroke-linecap="round" opacity="0.92">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>

      <!-- Plump horizontal side-view tiger torso -->
      <g class="quad-torso">
        <path class="quad-body-shape" d="M 96 124 C 118 116, 155 116, 175 128 C 187 136, 187 159, 174 169 C 155 178, 114 178, 95 168 C 83 160, 83 132, 96 124 Z"
              fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g clip-path="url(#${uid}-qbody-clip)">
          <g class="quad-body-stripes" stroke="#6d3412" stroke-width="5.2" stroke-linecap="round" fill="none" opacity="0.92">
            <path d="M 124 116 Q 127 130 123 142"/>
            <path d="M 140 115 Q 143 131 139 144"/>
            <path d="M 156 117 Q 159 131 155 143"/>
            <path d="M 171 122 Q 173 133 169 143"/>
          </g>
          <ellipse class="quad-belly" cx="136" cy="171" rx="34" ry="12" fill="#fff5e4"/>
        </g>
      </g>

      <!-- Near-side legs (in front of torso) -->
      <g class="quad-leg-fl" transform="translate(104, 158)">
        <rect class="quad-leg-shape" x="-10.5" y="0" width="21" height="30" rx="9.5" fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="quad-leg-stripes" clip-path="url(#${uid}-qleg-clip)" fill="none" stroke="#6d3412" stroke-width="4.2" stroke-linecap="round">
          <path d="M -11 10 Q 0 12.5 11 10"/>
          <path d="M -11 19 Q 0 21.5 11 19"/>
        </g>
        <g transform="translate(-1.5, 29.5) scale(0.95, 0.90)">
          <use class="quad-paw-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.1" stroke-linejoin="round"/>
          <g class="quad-toes" fill="none" stroke="#6b3716" stroke-width="2.2" stroke-linecap="round" opacity="0.95">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>
      <g class="quad-leg-hl" transform="translate(155, 158)">
        <rect class="quad-leg-shape" x="-10.5" y="0" width="21" height="30" rx="9.5" fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="quad-leg-stripes" clip-path="url(#${uid}-qleg-clip)" fill="none" stroke="#6d3412" stroke-width="4.2" stroke-linecap="round">
          <path d="M -11 10 Q 0 12.5 11 10"/>
          <path d="M -11 19 Q 0 21.5 11 19"/>
        </g>
        <g transform="translate(-1.5, 29.5) scale(0.95, 0.90)">
          <use class="quad-paw-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.1" stroke-linejoin="round"/>
          <g class="quad-toes" fill="none" stroke="#6b3716" stroke-width="2.2" stroke-linecap="round" opacity="0.95">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>
    </g>

    <!-- Plump Cub Body -->
    <g class="cat-body-group">
      <path class="cat-body-shape" d="M 67 134 C 60 162, 65 193.5, 110 193.5 C 155 193.5, 160 162, 153 134 C 147 117, 73 117, 67 134 Z"
            fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
      <g clip-path="url(#${uid}-body-clip)">
        <!-- Side body tiger stripes (visible when arms lift) -->
        <g class="tiger-body-stripes" stroke="#6d3412" stroke-width="4.6" stroke-linecap="round" fill="none" opacity="0.88">
          <path d="M 61 153 Q 71 155 78 152"/>
          <path d="M 60 164 Q 70 166 77 163"/>
          <path d="M 159 153 Q 149 155 142 152"/>
          <path d="M 160 164 Q 150 166 143 163"/>
        </g>
        <ellipse class="cat-belly" cx="110" cy="173" rx="28" ry="25" fill="#fff5e4"/>
      </g>
      <!-- Folded sitting hind haunches + matching cream hind paws -->
      <g class="cat-haunch-l">
        <path class="haunch-l-shape" d="M 79 159 C 61 155, 47 165, 45.5 180 C 45 188, 48.5 194, 58 196 L 84 194 C 91 188, 92 167, 79 159 Z"
              fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="haunch-stripes" clip-path="url(#${uid}-haunch-l-clip)" fill="none" stroke="#6d3412" stroke-width="4.4" stroke-linecap="round" opacity="0.92">
          <path d="M 46 168 Q 59 163 74 170"/>
          <path d="M 43 177 Q 55 173 66 177"/>
        </g>
        <g class="hind-paw-l" transform="translate(64.5, 186.5) scale(1.06, 1.0)">
          <use class="hind-paw-l-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
          <g class="foot-toes" fill="none" stroke="#6b3716" stroke-width="2.4" stroke-linecap="round" opacity="0.95">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>
      <g class="cat-haunch-r">
        <path class="haunch-r-shape" d="M 141 159 C 159 155, 173 165, 174.5 180 C 175 188, 171.5 194, 162 196 L 136 194 C 129 188, 128 167, 141 159 Z"
              fill="url(#${uid}-body)" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
        <g class="haunch-stripes" clip-path="url(#${uid}-haunch-r-clip)" fill="none" stroke="#6d3412" stroke-width="4.4" stroke-linecap="round" opacity="0.92">
          <path d="M 174 168 Q 161 163 146 170"/>
          <path d="M 177 177 Q 165 173 154 177"/>
        </g>
        <g class="hind-paw-r" transform="translate(155.5, 186.5) scale(1.06, 1.0)">
          <use class="hind-paw-r-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
          <g class="foot-toes" fill="none" stroke="#6b3716" stroke-width="2.4" stroke-linecap="round" opacity="0.95">
            <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
            <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
          </g>
        </g>
      </g>
    </g>

    <!-- Sleeping sprawled tiger paws -->
    <g class="cat-sleep-paws" opacity="0">
      <g transform="translate(53, 185) rotate(-78) scale(1.08, 0.95)">
        <use class="cat-spaw-l" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="2.8" stroke-linejoin="round"/>
        <g class="sleep-toes" fill="none" stroke="#6b3716" stroke-width="2.0" stroke-linecap="round" opacity="0.82">
          <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
          <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
        </g>
      </g>
      <g transform="translate(167, 185) rotate(78) scale(1.08, 0.95)">
        <use class="cat-spaw-r" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="2.8" stroke-linejoin="round"/>
        <g class="sleep-toes" fill="none" stroke="#6b3716" stroke-width="2.0" stroke-linecap="round" opacity="0.82">
          <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
          <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
        </g>
      </g>
    </g>

    <!-- Mini Mechanical Keyboard Prop -->
    <g class="prop-keyboard" opacity="0" transform="translate(46, 166)">
      <rect x="0" y="4" width="128" height="28" rx="9" fill="#fdf5e6" stroke="#d8a25e" stroke-width="2.6"/>
      <rect x="3" y="26" width="122" height="5" rx="2.5" fill="#e8cba0"/>
      <g class="kb-keys"></g>
    </g>

    <!-- Dynamic Tiger Forelegs (tucked cleanly behind chin/cheeks, zero neck seam) -->
    <g class="cat-arms">
      <path class="arm-l-fill" d="${buildArmPath(75.5, 131, 94.5, 186.5, -1)}" fill="url(#${uid}-body)" stroke="none"/>
      <g clip-path="url(#${uid}-arm-l-clip)">
        <g class="arm-l-stripes" fill="none" stroke="#6d3412" stroke-width="4.6" stroke-linecap="round">
          <path class="arm-l-stripe-0" d="M 65 152 Q 75 156 85 152"/>
          <path class="arm-l-stripe-1" d="M 68 166 Q 78 170 88 166"/>
        </g>
      </g>
      <path class="arm-l-outline" d="${buildArmPath(75.5, 131, 94.5, 186.5, -1)}" fill="none" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
      <path class="arm-r-fill" d="${buildArmPath(144.5, 131, 125.5, 186.5, 1)}" fill="url(#${uid}-body)" stroke="none"/>
      <g clip-path="url(#${uid}-arm-r-clip)">
        <g class="arm-r-stripes" fill="none" stroke="#6d3412" stroke-width="4.6" stroke-linecap="round">
          <path class="arm-r-stripe-0" d="M 155 152 Q 145 156 135 152"/>
          <path class="arm-r-stripe-1" d="M 152 166 Q 142 170 132 166"/>
        </g>
      </g>
      <path class="arm-r-outline" d="${buildArmPath(144.5, 131, 125.5, 186.5, 1)}" fill="none" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"/>
    </g>

    <!-- Big Chibi Tiger Head + Fluffy Ears + "王" Forehead Mark + Cream Muzzle -->
    <g class="cat-head-group">
      <!-- Left Round Tiger Ear -->
      <g class="cat-ear-l">
        <circle class="ear-l-outer" cx="68" cy="56" r="17.5" fill="#f29433" stroke="#6b3716" stroke-width="3.4"/>
        <circle class="ear-l-inner" cx="69" cy="58" r="9.8" fill="#f9b2b2"/>
      </g>
      <!-- Right Round Tiger Ear -->
      <g class="cat-ear-r">
        <circle class="ear-r-outer" cx="152" cy="56" r="17.5" fill="#f29433" stroke="#6b3716" stroke-width="3.4"/>
        <circle class="ear-r-inner" cx="151" cy="58" r="9.8" fill="#f9b2b2"/>
      </g>

      <!-- Smooth round chibi tiger head silhouette -->
      <path class="cat-head-shape"
            d="M 110 42 C 145 42, 173 66, 174 98 C 175 121, 149 140.5, 110 140.5 C 71 140.5, 45 121, 46 98 C 47 66, 75 42, 110 42 Z"
            fill="url(#${uid}-head)" stroke="#6b3716" stroke-width="3.4" stroke-linejoin="round"/>

      <!-- Tiger Stripes Clipped Inside Head -->
      <g clip-path="url(#${uid}-head-clip)">
        <!-- Subtle ink-wash crown shading & under-eye pale mist accents (only active on Ink Purple Tiger skin) -->
        <g class="ink-wash-head" opacity="0">
          <ellipse cx="110" cy="54" rx="52" ry="20" fill="#271e42" opacity="0.45"/>
          <ellipse cx="75" cy="111" rx="12" ry="5.5" fill="#ebe8f6" opacity="0.65"/>
          <ellipse cx="145" cy="111" rx="12" ry="5.5" fill="#ebe8f6" opacity="0.65"/>
        </g>
        <!-- Forehead "王" mark -->
        <g class="tiger-forehead" stroke="#6d3412" stroke-linecap="round" fill="none">
          <path d="M 92 53 Q 110 57 128 53" stroke-width="5"/>
          <path d="M 96 62 Q 110 65.5 124 62" stroke-width="4.6"/>
          <path d="M 91 71 Q 110 75 129 71" stroke-width="5"/>
          <path d="M 110 51 Q 111 62 110 73" stroke-width="4.6"/>
        </g>
        <!-- Left & right cheek tiger stripes -->
        <g class="tiger-cheek-stripes" stroke="#6d3412" stroke-width="5.2" stroke-linecap="round" fill="none">
          <path d="M 47 88 Q 57 93 68 94"/>
          <path d="M 45 103 Q 56 108 66 107"/>
          <path d="M 173 88 Q 163 93 152 94"/>
          <path d="M 175 103 Q 164 108 154 107"/>
        </g>
        <!-- Soft cream eyebrow patches (classic adorable cub markings) -->
        <ellipse class="cub-brow-l" cx="82" cy="76" rx="8.4" ry="3.8" fill="#fff7e8" opacity="0.92" transform="rotate(-12 82 76)"/>
        <ellipse class="cub-brow-r" cx="138" cy="76" rx="8.4" ry="3.8" fill="#fff7e8" opacity="0.92" transform="rotate(12 138 76)"/>
      </g>

      <!-- Soft cream oval muzzle -->
      <ellipse class="tiger-muzzle-base" cx="110" cy="120" rx="30" ry="20.5" fill="#fff9ef"/>

      <!-- Rosy blush -->
      <ellipse class="cat-blush-l" cx="69" cy="117" rx="10" ry="5.8" fill="#ff8c82" opacity="0.42"/>
      <ellipse class="cat-blush-r" cx="151" cy="117" rx="10" ry="5.8" fill="#ff8c82" opacity="0.42"/>

      <!-- Big Expressive Cursor-Tracking Eyes -->
      <g class="eyes-normal">
        <g class="eye-left">
          <ellipse class="eye-rim" cx="84" cy="94" rx="13.2" ry="14" fill="#ffffff" stroke="#57341a" stroke-width="1.8"/>
          <g class="pupil-l">
            <ellipse cx="84" cy="94.7" rx="10.2" ry="11" fill="url(#${uid}-eye-l)"/>
            <ellipse cx="84" cy="95" rx="5.8" ry="6.6" fill="#140c06"/>
            <circle cx="79.6" cy="89.4" r="3.7" fill="#ffffff"/>
            <circle cx="89.2" cy="99.2" r="1.7" fill="#ffffff" opacity="0.92"/>
          </g>
          <rect class="lid-l" x="68" y="78.5" width="32" height="0" rx="8" fill="#ffbd59"/>
        </g>
        <g class="eye-right">
          <ellipse class="eye-rim" cx="136" cy="94" rx="13.2" ry="14" fill="#ffffff" stroke="#57341a" stroke-width="1.8"/>
          <g class="pupil-r">
            <ellipse cx="136" cy="94.7" rx="10.2" ry="11" fill="url(#${uid}-eye-r)"/>
            <ellipse cx="136" cy="95" rx="5.8" ry="6.6" fill="#140c06"/>
            <circle cx="131.6" cy="89.4" r="3.7" fill="#ffffff"/>
            <circle cx="141.2" cy="99.2" r="1.7" fill="#ffffff" opacity="0.92"/>
          </g>
          <rect class="lid-r" x="120" y="78.5" width="32" height="0" rx="8" fill="#ffbd59"/>
        </g>
      </g>

      <!-- Happy crescent eyes -->
      <g class="eyes-happy" opacity="0">
        <path d="M 71 95 Q 84 82 97 95" fill="none" stroke="#57341a" stroke-width="3.8" stroke-linecap="round"/>
        <path d="M 123 95 Q 136 82 149 95" fill="none" stroke="#57341a" stroke-width="3.8" stroke-linecap="round"/>
      </g>

      <!-- Sleeping peaceful eyes -->
      <g class="eyes-sleep" opacity="0">
        <path d="M 71 96 Q 84 105 97 96" fill="none" stroke="#57341a" stroke-width="3.6" stroke-linecap="round"/>
        <path d="M 123 96 Q 136 105 149 96" fill="none" stroke="#57341a" stroke-width="3.6" stroke-linecap="round"/>
      </g>

      <!-- Starry glowing eyes overlay (coding) -->
      <g class="eyes-stars" opacity="0">
        <path class="star-l" d="M 84 85 L 86.3 91.2 L 92.5 93.5 L 86.3 95.8 L 84 102 L 81.7 95.8 L 75.5 93.5 L 81.7 91.2 Z" fill="#ffe66d" stroke="#38bdf8" stroke-width="1"/>
        <path class="star-r" d="M 136 85 L 138.3 91.2 L 144.5 93.5 L 138.3 95.8 L 136 102 L 133.7 95.8 L 127.5 93.5 L 133.7 91.2 Z" fill="#ffe66d" stroke="#38bdf8" stroke-width="1"/>
      </g>

      <!-- Sad eyebrows & tears -->
      <g class="brows-sad" opacity="0">
        <path d="M 71 83 L 93 77" fill="none" stroke="#5c361a" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M 149 83 L 127 77" fill="none" stroke="#5c361a" stroke-width="2.8" stroke-linecap="round"/>
      </g>
      <g class="tears-group" opacity="0">
        <path d="M 72 105 Q 68 112 72 116 Q 76 112 72 105 Z" fill="#7dd3fc" opacity="0.92"/>
        <path d="M 148 105 Q 144 112 148 116 Q 152 112 148 105 Z" fill="#7dd3fc" opacity="0.92"/>
      </g>

      <!-- Cute tiger nose + happy closed smile -->
      <g>
        <path class="cat-nose" d="M 102.5 105 Q 110 101.5 117.5 105 Q 114.5 111.5 110 113 Q 105.5 111.5 102.5 105 Z" fill="#f0788c" stroke="#c95668" stroke-width="1.1"/>
        <ellipse cx="107" cy="105.6" rx="1.8" ry="0.95" fill="#ffffff" opacity="0.55"/>
      </g>
      <g class="mouth-smile">
        <path d="M 110 112.8 L 110 116.2" fill="none" stroke="#5a361d" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M 96.5 115.5 Q 103 122 110 116.5 Q 117 122 123.5 115.5" fill="none" stroke="#5a361d" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <g class="mouth-open" opacity="0">
        <path d="M 100 116 Q 110 134 120 116 Z" fill="#b64a58" stroke="#5a361d" stroke-width="2" stroke-linejoin="round"/>
        <path d="M 104 124 Q 110 120 116 124 Q 115 132 110 132 Q 105 132 104 124 Z" fill="#f58b9b"/>
        <!-- Tiny cute cub fangs -->
        <polygon points="102,116.5 105,116.5 103.5,120.5" fill="#ffffff"/>
        <polygon points="115,116.5 118,116.5 116.5,120.5" fill="#ffffff"/>
      </g>
      <path class="mouth-sad" d="M 101 122 Q 110 115.5 119 122" fill="none" stroke="#5a361d" stroke-width="2.4" stroke-linecap="round" opacity="0"/>
      <ellipse class="mouth-o" cx="110" cy="121" rx="4.2" ry="4.6" fill="#d9687a" stroke="#5a361d" stroke-width="1.8" opacity="0"/>

      <!-- Whiskers -->
      <g class="whiskers-l" fill="none" stroke="#6d4728" stroke-width="1.8" stroke-linecap="round" opacity="0.8">
        <path d="M 68 109 Q 52 104 35 103"/>
        <path d="M 66 116 Q 50 116 34 118"/>
      </g>
      <g class="whiskers-r" fill="none" stroke="#6d4728" stroke-width="1.8" stroke-linecap="round" opacity="0.8">
        <path d="M 152 109 Q 168 104 185 103"/>
        <path d="M 154 116 Q 170 116 186 118"/>
      </g>
    </g>

    <!-- Independent Swinging/Flashing Circular Borderless Chest Quota Badge (no collar) -->
    <g class="cat-collar-group">
      <g class="cat-tag-pivot" transform="translate(110, 144.5)">
        <g class="cat-tag-body">
          <circle class="tag-fill" cx="0" cy="14.5" r="15.5" fill="#159957" stroke="none"/>
          <g clip-path="url(#${uid}-tag-clip)">
            <circle cx="0" cy="14.5" r="15.5" fill="url(#${uid}-tag-grad)" stroke="none"/>
            <rect class="tag-shine" x="-21" y="-2" width="12" height="33" rx="6" fill="#ffffff" opacity="0"/>
          </g>
          <text class="tag-text" x="0" y="14.8" text-anchor="middle" dominant-baseline="central"
                font-family="Segoe UI, Arial, Microsoft YaHei UI, system-ui, sans-serif" font-weight="700" font-size="11.6" fill="#ffffff">?</text>
        </g>
      </g>
    </g>

    <!-- Independent Animated Front Paws (matching hind paws in shape, stroke & toe lines) -->
    <g class="cat-paw-l" transform="translate(94.5, 186.5) rotate(0) scale(1.02, 1.0)">
      <use class="paw-l-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
      <g class="paw-l-toes" fill="none" stroke="#6b3716" stroke-width="2.4" stroke-linecap="round" opacity="0.95">
        <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
        <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
      </g>
      <g class="paw-l-pads" opacity="0">
        <ellipse cx="0" cy="-1.5" rx="5.2" ry="3.8" fill="#f595a3"/>
        <ellipse cx="-7.2" cy="4.6" rx="2.3" ry="2.5" fill="#f595a3"/>
        <ellipse cx="0" cy="6.2" rx="2.4" ry="2.6" fill="#f595a3"/>
        <ellipse cx="7.2" cy="4.6" rx="2.3" ry="2.5" fill="#f595a3"/>
        <ellipse class="pad-shine" cx="-1.6" cy="-2.6" rx="1.5" ry="0.9" fill="#ffffff" opacity="0.35"/>
      </g>
    </g>
    <g class="cat-paw-r" transform="translate(125.5, 186.5) rotate(0) scale(1.02, 1.0)">
      <use class="paw-r-fill" href="#${uid}-paw" vector-effect="non-scaling-stroke" fill="#fff3df" stroke="#6b3716" stroke-width="3.2" stroke-linejoin="round"/>
      <g class="paw-r-toes" fill="none" stroke="#6b3716" stroke-width="2.4" stroke-linecap="round" opacity="0.95">
        <path vector-effect="non-scaling-stroke" d="M 4.5 8.6 Q 4.2 5.4 3.6 2.6"/>
        <path vector-effect="non-scaling-stroke" d="M -4.5 8.6 Q -4.2 5.4 -3.6 2.6"/>
      </g>
      <g class="paw-r-pads" opacity="0">
        <ellipse cx="0" cy="-1.5" rx="5.2" ry="3.8" fill="#f595a3"/>
        <ellipse cx="-7.2" cy="4.6" rx="2.3" ry="2.5" fill="#f595a3"/>
        <ellipse cx="0" cy="6.2" rx="2.4" ry="2.6" fill="#f595a3"/>
        <ellipse cx="7.2" cy="4.6" rx="2.3" ry="2.5" fill="#f595a3"/>
        <ellipse class="pad-shine" cx="-1.6" cy="-2.6" rx="1.5" ry="0.9" fill="#ffffff" opacity="0.35"/>
      </g>
    </g>
  </g>

  <!-- Foreground animated props -->
  <g class="prop-thought" opacity="0">
    <circle cx="156" cy="52" r="4" fill="#ffffff" stroke="#64748b" stroke-width="1.8"/>
    <circle cx="166" cy="43" r="5.5" fill="#ffffff" stroke="#64748b" stroke-width="1.8"/>
    <rect x="158" y="12" width="54" height="25" rx="12.5" fill="#ffffff" stroke="#64748b" stroke-width="1.8"/>
    <circle class="tdot-0" cx="173" cy="24.5" r="3.2" fill="#eb7a4d"/>
    <circle class="tdot-1" cx="185" cy="24.5" r="3.2" fill="#cbd5e1"/>
    <circle class="tdot-2" cx="197" cy="24.5" r="3.2" fill="#cbd5e1"/>
  </g>

  <g class="prop-code" opacity="0">
    <rect x="144" y="12" width="68" height="28" rx="9" fill="rgba(24, 35, 52, 0.88)" stroke="none"/>
    <text class="code-text" x="178" y="26.5" text-anchor="middle" dominant-baseline="central"
          font-family="Consolas, Menlo, monospace" font-weight="700" font-size="12.5" fill="#e2f1ff">&lt;/&gt;</text>
  </g>

  <g class="prop-wave" opacity="0" stroke="#f59e0b" stroke-width="2.6" stroke-linecap="round" fill="none">
    <path class="wave-1" d="M 187 86 Q 196 96 187 107"/>
    <path class="wave-2" d="M 195 82 Q 206 96 195 111"/>
  </g>

  <g class="prop-sweat" opacity="0">
    <path d="M 164 62 Q 157 74 164 81 Q 171 74 164 62 Z" fill="#7dd3fc" stroke="#29709e" stroke-width="1.6"/>
    <ellipse cx="161.5" cy="73" rx="1.6" ry="3" fill="#e0f5ff"/>
  </g>

  <g class="layer-fx"></g>
</svg>`;
  }

  class CatRig {
    constructor(container, opts = {}) {
      this.container = container;
      this.uid = "tig" + Math.random().toString(36).slice(2, 7);
      this.container.innerHTML = buildRigMarkup(this.uid);
      this.svg = container.querySelector("svg");

      this.$ = (sel) => this.svg.querySelector(sel);
      this.shadow = this.$(".cat-shadow");
      this.root = this.$(".cat-root");
      this.tailGroup = this.$(".cat-tail-group");
      this.tailOut = this.$(".cat-tail-outline");
      this.tailFill = this.$(".cat-tail-fill");
      this.tailBands = this.$(".cat-tail-bands");
      this.tailTip = this.$(".cat-tail-tip");
      this.quadWalk = this.$(".cat-quad-walk");
      this.quadTorso = this.$(".quad-torso");
      this.quadBodyShape = this.$(".quad-body-shape");
      this.quadBodyStripes = this.$(".quad-body-stripes");
      this.quadBelly = this.$(".quad-belly");
      this.quadTailOut = this.$(".quad-tail-outline");
      this.quadTailFill = this.$(".quad-tail-fill");
      this.quadTailBands = this.$(".quad-tail-bands");
      this.quadTailTip = this.$(".quad-tail-tip");
      this.quadLegFL = this.$(".quad-leg-fl");
      this.quadLegFR = this.$(".quad-leg-fr");
      this.quadLegHL = this.$(".quad-leg-hl");
      this.quadLegHR = this.$(".quad-leg-hr");
      this.quadLegShapes = this.svg.querySelectorAll(".quad-leg-shape");
      this.quadLegStripes = this.svg.querySelectorAll(".quad-leg-stripes");
      this.quadPawFills = this.svg.querySelectorAll(".quad-paw-fill");
      this.bodyGroup = this.$(".cat-body-group");
      this.bodyShape = this.$(".cat-body-shape");
      this.bodyStripes = this.$(".tiger-body-stripes");
      this.belly = this.$(".cat-belly");
      this.haunchLGroup = this.$(".cat-haunch-l");
      this.haunchRGroup = this.$(".cat-haunch-r");
      this.haunchL = this.$(".haunch-l-shape");
      this.haunchR = this.$(".haunch-r-shape");
      this.haunchStripes = this.svg.querySelectorAll(".haunch-stripes");
      this.hindPawL = this.$(".hind-paw-l");
      this.hindPawR = this.$(".hind-paw-r");
      this.hindPawLFill = this.$(".hind-paw-l-fill");
      this.hindPawRFill = this.$(".hind-paw-r-fill");
      this.sleepPaws = this.$(".cat-sleep-paws");
      this.spawL = this.$(".cat-spaw-l");
      this.spawR = this.$(".cat-spaw-r");
      this.headGroup = this.$(".cat-head-group");
      this.headShape = this.$(".cat-head-shape");
      this.foreheadStripes = this.$(".tiger-forehead");
      this.cheekStripes = this.$(".tiger-cheek-stripes");
      this.inkWashHead = this.$(".ink-wash-head");
      this.cubBrows = this.svg.querySelectorAll(".cub-brow-l, .cub-brow-r");
      this.eyeRims = this.svg.querySelectorAll(".eye-rim");
      this.eyeLinePaths = this.svg.querySelectorAll(".eyes-happy path, .eyes-sleep path, .brows-sad path");
      this.catNose = this.$(".cat-nose");
      this.muzzleEls = this.svg.querySelectorAll(".tiger-muzzle-base");
      this.earL = this.$(".cat-ear-l");
      this.earR = this.$(".cat-ear-r");
      this.earLOut = this.$(".ear-l-outer");
      this.earLIn = this.$(".ear-l-inner");
      this.earROut = this.$(".ear-r-outer");
      this.earRIn = this.$(".ear-r-inner");
      this.blushL = this.$(".cat-blush-l");
      this.blushR = this.$(".cat-blush-r");
      this.eyesNormal = this.$(".eyes-normal");
      this.eyesHappy = this.$(".eyes-happy");
      this.eyesSleep = this.$(".eyes-sleep");
      this.eyesStars = this.$(".eyes-stars");
      this.starL = this.$(".star-l");
      this.starR = this.$(".star-r");
      this.pupilL = this.$(".pupil-l");
      this.pupilR = this.$(".pupil-r");
      this.lidL = this.$(".lid-l");
      this.lidR = this.$(".lid-r");
      this.browsSad = this.$(".brows-sad");
      this.tears = this.$(".tears-group");
      this.mouthSmile = this.$(".mouth-smile");
      this.mouthOpen = this.$(".mouth-open");
      this.mouthSad = this.$(".mouth-sad");
      this.mouthO = this.$(".mouth-o");
      this.whiskersL = this.$(".whiskers-l");
      this.whiskersR = this.$(".whiskers-r");
      this.collarGroup = this.$(".cat-collar-group");
      this.tagPivot = this.$(".cat-tag-pivot");
      this.tagBody = this.$(".cat-tag-body");
      this.tagFill = this.$(".tag-fill");
      this.tagShine = this.$(".tag-shine");
      this.tagText = this.$(".tag-text");
      this.keyboard = this.$(".prop-keyboard");
      this.kbKeysGroup = this.$(".kb-keys");
      this.pawL = this.$(".cat-paw-l");
      this.pawR = this.$(".cat-paw-r");
      this.armGroup = this.$(".cat-arms");
      this.armLOut = this.$(".arm-l-outline");
      this.armROut = this.$(".arm-r-outline");
      this.armLFill = this.$(".arm-l-fill");
      this.armRFill = this.$(".arm-r-fill");
      this.armLClip = this.$(".arm-l-clip-shape");
      this.armRClip = this.$(".arm-r-clip-shape");
      this.armStripes = this.svg.querySelectorAll(".arm-l-stripes, .arm-r-stripes");
      this.armLStripePaths = [this.$(".arm-l-stripe-0"), this.$(".arm-l-stripe-1")];
      this.armRStripePaths = [this.$(".arm-r-stripe-0"), this.$(".arm-r-stripe-1")];
      this.pawLFill = this.$(".paw-l-fill");
      this.pawRFill = this.$(".paw-r-fill");
      this.pawLPads = this.$(".paw-l-pads");
      this.pawRPads = this.$(".paw-r-pads");
      this.pawLToes = this.$(".paw-l-toes");
      this.pawRToes = this.$(".paw-r-toes");
      this.propThought = this.$(".prop-thought");
      this.tdots = [this.$(".tdot-0"), this.$(".tdot-1"), this.$(".tdot-2")];
      this.propCode = this.$(".prop-code");
      this.codeText = this.$(".code-text");
      this.propWave = this.$(".prop-wave");
      this.propSweat = this.$(".prop-sweat");
      this.fxLayer = this.$(".layer-fx");

      this.kbKeys = [];
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 8; col++) {
          const r = el("rect", {
            x: 8 + col * 14.3,
            y: 8 + row * 9.5,
            width: 11.5,
            height: 7.2,
            rx: 2.2,
            fill: "#ffffff",
            stroke: "#e3c596",
            "stroke-width": 1,
          });
          this.kbKeysGroup.appendChild(r);
          this.kbKeys.push(r);
        }
      }

      this.skin = 0;
      this.state = "idle";
      this.facing = -1; // -1: natural/facing left (tail on right), +1: flipped/facing right (tail on left)
      this.badgeText = "?";
      this.badgeTone = "unknown";
      this.stateEnteredAt = performance.now();
      this.gazeTargetX = 0;
      this.gazeTargetY = 0;
      this.gazeX = 0;
      this.gazeY = 0;
      this.hovering = false;
      this.squash = 0;

      this.nextBlink = performance.now() + 2600;
      this.blinkStart = 0;
      this.nextTwitch = performance.now() + 4200;
      this.twitchStart = 0;
      this.twitchSide = 1;

      this.particles = [];
      this.lastParticleAt = 0;
      this.lastKeyTapAt = 0;
      this.litKeyIdx = -1;
      this.tapSide = 0;

      this.setSkin(opts.skin || 0);
      this.setBadge(opts.badgeText || "?", opts.badgeTone || "unknown");

      this.isStatic = Boolean(opts.static);
      this._raf = 0;
      this._lastFrame = performance.now();
      this._loop = this._loop.bind(this);
      if (this.isStatic) {
        this._lastFrame = 0;
        this._loop(0);
      } else {
        this._raf = requestAnimationFrame(this._loop);
      }
    }

    destroy() {
      if (this._raf) cancelAnimationFrame(this._raf);
    }

    setGaze(nx, ny) {
      this.gazeTargetX = clamp(Number(nx) || 0, -1, 1);
      this.gazeTargetY = clamp(Number(ny) || 0, -1, 1);
    }

    setFacing(dir) {
      this.facing = Number(dir) > 0 ? 1 : -1;
    }

    setHover(flag) {
      if (flag && !this.hovering) this.squash = 0.14;
      this.hovering = Boolean(flag);
    }

    poke() {
      this.squash = 0.24;
      for (let i = 0; i < 4; i++) {
        this.spawnParticle("star", 110 + (Math.random() - 0.5) * 65, 86 + (Math.random() - 0.5) * 30);
      }
    }

    setState(nextState) {
      const s = nextState || "idle";
      if (s !== this.state) {
        this.state = s;
        this.stateEnteredAt = performance.now();
        if (s === "success" || s === "recovered") {
          for (let i = 0; i < 6; i++) {
            this.spawnParticle("star", 110 + (Math.random() - 0.5) * 90, 72 + (Math.random() - 0.5) * 36);
          }
        } else if (s === "petted") {
          for (let i = 0; i < 4; i++) {
            this.spawnParticle("heart", 110 + (Math.random() - 0.5) * 70, 62 + (Math.random() - 0.5) * 20);
          }
        }
      }
    }

    setBadge(text, tone) {
      this.badgeText = String(text || "?");
      this.badgeTone = tone || "unknown";
      this.tagText.textContent = this.badgeText;
      const n = this.badgeText.length;
      this.tagText.setAttribute("font-size", n <= 2 ? "12.5" : n === 3 ? "11.6" : n === 4 ? "9.8" : "8.6");
    }

    setSkin(index) {
      this.skin = ((Number(index) || 0) % 4 + 4) % 4;
      const p = PALETTES[this.skin];
      this.svg.querySelector(".g-body-top").setAttribute("stop-color", p.bodyTop);
      this.svg.querySelector(".g-body-bot").setAttribute("stop-color", p.bodyBot);
      this.svg.querySelector(".g-head-top").setAttribute("stop-color", p.bodyTop);
      this.svg.querySelector(".g-head-bot").setAttribute("stop-color", p.bodyBot);
      this.svg.querySelectorAll(".g-eye-out").forEach((n) => n.setAttribute("stop-color", p.eyeOuter));
      this.svg.querySelectorAll(".g-eye-in").forEach((n) => n.setAttribute("stop-color", p.eyeInner));

      const ink = Boolean(p.inkWash);
      this.belly.setAttribute("fill", p.belly);
      this.muzzleEls.forEach((n) => n.setAttribute("fill", p.muzzle));
      this.tailOut.setAttribute("stroke", p.stroke);
      this.tailFill.setAttribute("stroke", p.tail);
      this.tailBands.setAttribute("stroke", p.tailStripe);
      this.tailBands.setAttribute("stroke-dasharray", ink ? "6.6 9.2" : "5.8 10");
      this.tailTip.setAttribute("fill", p.tailTip);
      this.bodyShape.setAttribute("stroke", p.stroke);
      this.headShape.setAttribute("stroke", p.stroke);
      this.bodyStripes.setAttribute("stroke", p.stripe);
      this.foreheadStripes.setAttribute("stroke", p.stripe);
      this.foreheadStripes.querySelectorAll("path").forEach((n, i) => {
        n.setAttribute("stroke-width", ink ? (i % 2 === 0 ? "5.4" : "4.8") : (i % 2 === 0 ? "5" : "4.6"));
      });
      this.cheekStripes.setAttribute("stroke", p.stripe);
      this.cheekStripes.setAttribute("stroke-width", ink ? "5.8" : "5.2");
      if (this.inkWashHead) this.inkWashHead.setAttribute("opacity", ink ? "1" : "0");
      this.cubBrows.forEach((n) => n.setAttribute("fill", p.brow || "#fff7e8"));
      this.eyeRims.forEach((n) => {
        n.setAttribute("stroke", p.eyeRim || "#57341a");
        n.setAttribute("stroke-width", ink ? "2.4" : "1.8");
      });
      this.eyeLinePaths.forEach((n) => n.setAttribute("stroke", p.eyeLine || "#57341a"));
      if (this.catNose) {
        this.catNose.setAttribute("fill", p.nose || "#f0788c");
        this.catNose.setAttribute("stroke", p.noseStroke || "#c95668");
      }

      this.earLOut.setAttribute("fill", p.earOuter);
      this.earLOut.setAttribute("stroke", p.earRim);
      this.earLIn.setAttribute("fill", p.earInner);
      this.earROut.setAttribute("fill", p.earOuter);
      this.earROut.setAttribute("stroke", p.earRim);
      this.earRIn.setAttribute("fill", p.earInner);
      this.whiskersL.setAttribute("stroke", p.stroke);
      this.whiskersR.setAttribute("stroke", p.stroke);
      this.blushL.setAttribute("fill", p.blush);
      this.blushR.setAttribute("fill", p.blush);
      this.armLOut.setAttribute("stroke", p.stroke);
      this.armROut.setAttribute("stroke", p.stroke);
      this.armStripes.forEach((n) => {
        n.setAttribute("stroke", p.stripe);
        n.setAttribute("stroke-width", ink ? "5.4" : "4.6");
      });
      this.haunchL.setAttribute("stroke", p.stroke);
      this.haunchR.setAttribute("stroke", p.stroke);
      this.haunchStripes.forEach((n) => {
        n.setAttribute("stroke", p.stripe);
        n.setAttribute("stroke-width", ink ? "5.2" : "4.4");
      });
      this.quadBodyShape.setAttribute("stroke", p.stroke);
      this.quadBodyStripes.setAttribute("stroke", p.stripe);
      this.quadBelly.setAttribute("fill", p.belly);
      this.quadTailOut.setAttribute("stroke", p.stroke);
      this.quadTailFill.setAttribute("stroke", p.tail);
      this.quadTailBands.setAttribute("stroke", p.tailStripe);
      this.quadTailBands.setAttribute("stroke-dasharray", ink ? "6.6 9.0" : "5.8 9.6");
      this.quadTailTip.setAttribute("fill", p.tailTip);
      this.quadLegShapes.forEach((n) => n.setAttribute("stroke", p.stroke));
      this.quadLegStripes.forEach((n) => {
        n.setAttribute("stroke", p.stripe);
        n.setAttribute("stroke-width", ink ? "4.8" : "4.2");
      });
      this.lidL.setAttribute("fill", p.lid || p.bodyTop);
      this.lidR.setAttribute("fill", p.lid || p.bodyTop);

      for (const n of [this.spawL, this.spawR, this.pawLFill, this.pawRFill, this.hindPawLFill, this.hindPawRFill, ...this.quadPawFills]) {
        n.setAttribute("fill", p.paw);
        n.setAttribute("stroke", p.stroke);
      }
      this.svg.querySelectorAll(".foot-toes path, .paw-l-toes path, .paw-r-toes path, .sleep-toes path, .quad-toes path").forEach((n) => n.setAttribute("stroke", p.stroke));
      this.svg.querySelectorAll(".paw-l-pads ellipse, .paw-r-pads ellipse, .hind-pads ellipse").forEach((n) => {
        n.setAttribute("fill", n.classList.contains("pad-shine") ? "#ffffff" : p.pad);
      });
    }

    spawnParticle(kind, x, y) {
      if (this.particles.length > 18) return;
      let node;
      if (kind === "heart") {
        node = el("path", {
          d: "M 0 3 C -6 -3, -10 2, 0 11 C 10 2, 6 -3, 0 3 Z",
          fill: Math.random() > 0.4 ? "#ff6b8b" : "#ff96b0",
          stroke: "#b83256",
          "stroke-width": 1,
        });
      } else if (kind === "star") {
        node = el("path", {
          d: "M 0 -8 L 2.2 -2.2 L 8 0 L 2.2 2.2 L 0 8 L -2.2 2.2 L -8 0 L -2.2 -2.2 Z",
          fill: Math.random() > 0.35 ? "#ffd84d" : "#6ee7b7",
          stroke: "#a16207",
          "stroke-width": 0.9,
        });
      } else if (kind === "zzz") {
        node = el("text", {
          "font-family": "Segoe UI, system-ui, sans-serif",
          "font-weight": "800",
          "font-size": Math.random() > 0.5 ? "14" : "18",
          fill: "#93b4ff",
          stroke: "#334155",
          "stroke-width": 0.8,
        });
        node.textContent = Math.random() > 0.5 ? "z" : "Z";
      } else {
        node = el("circle", { r: 2.6, fill: "#7dd3fc" });
      }

      this.fxLayer.appendChild(node);
      this.particles.push({
        kind,
        node,
        x,
        y,
        vx: (Math.random() - 0.5) * 26,
        vy: -(26 + Math.random() * 26),
        life: 0,
        maxLife: kind === "zzz" ? 1.8 : 1.05 + Math.random() * 0.45,
        scale: 0.7 + Math.random() * 0.45,
      });
    }

    _updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          pt.node.remove();
          this.particles.splice(i, 1);
          continue;
        }
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        const p = pt.life / pt.maxLife;
        const alpha = p < 0.2 ? p / 0.2 : Math.max(0, 1 - (p - 0.2) / 0.8);
        const s = pt.scale * (pt.kind === "star" ? 0.6 + 0.6 * Math.sin(p * Math.PI) : 0.85 + p * 0.35);
        pt.node.setAttribute("opacity", alpha.toFixed(2));
        pt.node.setAttribute("transform", `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) scale(${s.toFixed(2)})`);
      }
    }

    _loop(now) {
      const dt = Math.min(0.05, (now - this._lastFrame) / 1000);
      this._lastFrame = now;
      const t = now / 1000;
      const st = this.state;
      const sinceState = (now - this.stateEnteredAt) / 1000;

      this.gazeX = lerp(this.gazeX, this.gazeTargetX, Math.min(1, dt * 12));
      this.gazeY = lerp(this.gazeY, this.gazeTargetY, Math.min(1, dt * 12));
      this.squash = lerp(this.squash, 0, Math.min(1, dt * 10));

      let rootY = 0;
      let rootX = 0;
      let rootScaleX = 1 + this.squash * 0.45;
      let rootScaleY = 1 - this.squash * 0.4;
      let headAngle = this.gazeX * 5.2;
      let headX = this.gazeX * 2.2;
      let headY = this.gazeY * 1.6;
      let earLDrop = 0;
      let earRDrop = 0;

      const breath = Math.sin(t * 2.2);
      let bodyScaleY = 1 + breath * 0.018;
      let bodyScaleX = 1 - breath * 0.01;

      let blinkAmount = 0;
      if (now >= this.nextBlink) {
        this.blinkStart = now;
        const doubleBlink = Math.random() < 0.22;
        this.nextBlink = now + (doubleBlink ? 320 : 2800 + Math.random() * 2800);
      }
      if (this.blinkStart) {
        const bAge = now - this.blinkStart;
        if (bAge < 160) blinkAmount = Math.sin((bAge / 160) * Math.PI);
        else this.blinkStart = 0;
      }

      if (now >= this.nextTwitch && (st === "idle" || st === "waiting")) {
        this.twitchStart = now;
        this.twitchSide = Math.random() < 0.5 ? -1 : 1;
        this.nextTwitch = now + 4500 + Math.random() * 5000;
      }
      if (this.twitchStart) {
        const twAge = now - this.twitchStart;
        if (twAge < 220) {
          const tw = Math.sin((twAge / 220) * Math.PI * 2) * 10;
          if (this.twitchSide < 0) earLDrop += tw;
          else earRDrop += tw;
        } else {
          this.twitchStart = 0;
        }
      }

      let tailFreq = 2.0;
      let tailAmp = 12;
      let tailLift = 0;
      if (st === "walk") {
        tailFreq = 6.2;
        tailAmp = 15;
        tailLift = -12;
      } else if (st === "success" || st === "recovered" || st === "petted") {
        tailFreq = 6.6;
        tailAmp = 18;
        tailLift = -7;
      } else if (st === "working" || st === "coding" || st === "tool") {
        tailFreq = 4.8;
        tailAmp = 13;
      } else if (st === "failed" || st === "low_quota") {
        tailFreq = 0.8;
        tailAmp = 4;
        tailLift = 16;
      } else if (st === "exhausted") {
        tailFreq = 0.9;
        tailAmp = 6;
        tailLift = 22;
      }
      const tailWave = Math.sin(t * tailFreq) * tailAmp;
      const tx = 186 + tailWave;
      const ty = 123 + tailLift + Math.cos(t * tailFreq) * 4.5;
      const cx = 191 + tailWave * 0.45;
      const cy = 162 + tailLift * 0.5;
      const tailD = `M 152 174 Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`;
      this.tailOut.setAttribute("d", tailD);
      this.tailFill.setAttribute("d", tailD);
      this.tailBands.setAttribute("d", tailD);
      this.tailTip.setAttribute("cx", tx.toFixed(1));
      this.tailTip.setAttribute("cy", ty.toFixed(1));

      let tagAngle = 0;
      let tagDx = 0;
      let tagShineOpacity = 0;
      let tagShineX = -26;
      let effectiveTone = this.badgeTone;
      let effectiveText = this.badgeText;

      let pawLX = 94.5, pawLY = 186.5, pawLAng = 0, pawLPadOp = 0;
      let pawRX = 125.5, pawRY = 186.5, pawRAng = 0, pawRPadOp = 0;

      let showEyes = "normal";
      let showStars = 0;
      let showBrowsSad = 0;
      let showTears = 0;
      let mouthMode = "smile";
      let showKeyboard = 0;
      let showThought = 0;
      let showCode = 0;
      let showWave = 0;
      let showSweat = 0;
      let sleepFlat = 0;
      let walkMode = 0;
      let walkPhase = 0;
      let walkBounce = 0;
      let blushOp = 0.38;

      if (st === "walk") {
        walkMode = 1;
        walkPhase = t * 8.4;
        walkBounce = -Math.abs(Math.sin(walkPhase)) * 4.5;
        rootY = 0;
        headX = -32;
        headY = 23 + walkBounce * 0.9;
        headAngle = Math.sin(walkPhase - 0.5) * 3.6;
        mouthMode = "smile";
        blushOp = 0.48;
        tagAngle = Math.sin(walkPhase) * 3.2;

        // Animated trailing quadruped tail
        const qw = Math.sin(t * 6.4) * 11;
        const qtx = 202 + qw * 0.65;
        const qty = 98 + Math.cos(t * 6.4) * 5 + walkBounce * 0.5;
        const qcx = 205 + qw * 0.3;
        const qcy = 132 + walkBounce * 0.6;
        const qd = `M 176 ${(140 + walkBounce * 0.8).toFixed(1)} Q ${qcx.toFixed(1)} ${qcy.toFixed(1)} ${qtx.toFixed(1)} ${qty.toFixed(1)}`;
        this.quadTailOut.setAttribute("d", qd);
        this.quadTailFill.setAttribute("d", qd);
        this.quadTailBands.setAttribute("d", qd);
        this.quadTailTip.setAttribute("cx", qtx.toFixed(1));
        this.quadTailTip.setAttribute("cy", qty.toFixed(1));
      } else if (st === "thinking") {
        headAngle = 11 + Math.sin(t * 2.1) * 2.5;
        headY = -1;
        mouthMode = "o";
        pawRX = 125;
        pawRY = 129 + Math.sin(t * 2.4) * 1.5;
        pawRAng = 136;
        tagAngle = Math.sin(t * 3.8) * 10;
        tagDx = Math.sin(t * 3.8) * 2.5;
        showThought = 1;
        const activeDot = Math.floor(t * 2.8) % 3;
        this.tdots.forEach((d, idx) => {
          d.setAttribute("fill", idx === activeDot ? "#eb7a4d" : "#cbd5e1");
          d.setAttribute("r", idx === activeDot ? "3.7" : "2.8");
        });
      } else if (st === "working" || st === "coding" || st === "tool") {
        showKeyboard = 1;
        const speed = st === "working" ? 13 : st === "coding" ? 9.5 : 12;
        const tap = Math.sin(t * speed);
        headY = 4 + Math.abs(tap) * 1.8;
        headAngle = Math.sin(t * speed * 0.5) * 3.2;
        pawLX = 86 + Math.sin(t * speed) * 4;
        pawLY = 173 - Math.max(0, tap) * 8;
        pawRX = 134 - Math.sin(t * speed) * 4;
        pawRY = 173 - Math.max(0, -tap) * 8;
        mouthMode = st === "coding" ? "open" : "smile";

        if (now - this.lastKeyTapAt > (st === "working" ? 105 : st === "coding" ? 145 : 125)) {
          this.lastKeyTapAt = now;
          this.tapSide = 1 - this.tapSide;
          const base = this.tapSide === 0 ? 0 : 4;
          const row = Math.random() < 0.5 ? 0 : 1;
          this.litKeyIdx = row * 8 + base + Math.floor(Math.random() * 4);
          if (Math.random() < 0.45) {
            this.spawnParticle("spark", 62 + Math.random() * 96, 162);
          }
        }
        const keyGlow = st === "coding" ? "#38bdf8" : "#f59e0b";
        this.kbKeys.forEach((k, idx) => {
          const lit = idx === this.litKeyIdx;
          k.setAttribute("fill", lit ? keyGlow : "#ffffff");
          k.setAttribute("transform", lit ? "translate(0, 1.5)" : "");
        });

        if (st === "coding") {
          showStars = 1;
          showCode = 1;
          const codeLabels = ["</>", "{ }", "fn()", "ai++"];
          this.codeText.textContent = codeLabels[Math.floor(t * 1.3) % codeLabels.length];
          this.propCode.setAttribute("transform", `translate(0, ${(Math.sin(t * 3.2) * 3.5).toFixed(1)})`);
          const starRot = (t * 60) % 360;
          this.starL.setAttribute("transform", `rotate(${starRot.toFixed(1)} 84 94)`);
          this.starR.setAttribute("transform", `rotate(${(-starRot).toFixed(1)} 136 94)`);
        }
      } else if (st === "waiting") {
        headY = -4;
        headAngle = -4 + Math.sin(t * 3.5) * 3;
        mouthMode = "open";
        const wave = Math.sin(t * 8.5);
        pawRX = 167 + wave * 4.5;
        pawRY = 115 + Math.cos(t * 8.5) * 2.5;
        pawRAng = 204 + wave * 14;
        pawRPadOp = 1;
        showWave = 1;
        this.propWave.setAttribute("transform", `translate(${(wave * 2.5).toFixed(1)}, 0)`);
      } else if (st === "success" || st === "recovered") {
        const hopPhase = (t * 2.4) % 1;
        const jump = Math.sin(hopPhase * Math.PI);
        rootY = -jump * 24;
        rootScaleX = 1 - jump * 0.06 + (hopPhase < 0.12 ? 0.07 : 0);
        rootScaleY = 1 + jump * 0.07 - (hopPhase < 0.12 ? 0.06 : 0);
        showEyes = jump > 0.35 ? "happy" : "normal";
        mouthMode = "open";
        blushOp = 0.65;
        pawLX = 57;
        pawLY = 120 - jump * 10;
        pawLAng = 152;
        pawLPadOp = 1;
        pawRX = 163;
        pawRY = 120 - jump * 10;
        pawRAng = 208;
        pawRPadOp = 1;

        const shineP = (t * 1.4) % 1;
        if (shineP < 0.55) {
          tagShineOpacity = Math.sin((shineP / 0.55) * Math.PI) * 0.65;
          tagShineX = lerp(-24, 16, shineP / 0.55);
        }
        if (st === "recovered") {
          const recT = clamp(sinceState / 1.4, 0, 1);
          this.tagFill.setAttribute("fill", mixHex("#5a6373", "#159957", recT));
        }
        if (now - this.lastParticleAt > 360) {
          this.lastParticleAt = now;
          this.spawnParticle("star", 110 + (Math.random() - 0.5) * 95, 55 + Math.random() * 30);
        }
      } else if (st === "failed") {
        earLDrop = -28;
        earRDrop = 28;
        headY = 7;
        headAngle = -4;
        showBrowsSad = 1;
        mouthMode = "sad";
        effectiveTone = "orange_red";
        showSweat = 1;
        this.propSweat.setAttribute("transform", `translate(0, ${((t * 12) % 9).toFixed(1)})`);
      } else if (st === "low_quota") {
        earLDrop = -22;
        earRDrop = 22;
        headY = 5;
        showBrowsSad = 1;
        showTears = 1;
        mouthMode = "sad";
        pawLX = 94;
        pawLY = 174 + Math.sin(t * 10) * 1;
        pawRX = 126;
        pawRY = 174 - Math.sin(t * 10) * 1;
        effectiveTone = "red";
        tagDx = Math.sin(t * 38) * 3.2;
        tagAngle = Math.sin(t * 38) * 5;
      } else if (st === "exhausted") {
        sleepFlat = 1;
        showEyes = "sleep";
        mouthMode = "smile";
        headY = 55 + Math.sin(t * 1.4) * 1.6;
        headAngle = 0;
        earLDrop = -14;
        earRDrop = 14;
        effectiveTone = "zero";
        effectiveText = "0%";
        if (now - this.lastParticleAt > 780) {
          this.lastParticleAt = now;
          this.spawnParticle("zzz", 148 + Math.random() * 14, 118);
        }
      } else if (st === "petted") {
        showEyes = "happy";
        mouthMode = "smile";
        blushOp = 0.78;
        earLDrop = -14;
        earRDrop = 14;
        headAngle = Math.sin(t * 6.5) * 6;
        rootX = Math.sin(t * 32) * 0.7;
        if (now - this.lastParticleAt > 280) {
          this.lastParticleAt = now;
          this.spawnParticle("heart", 110 + (Math.random() - 0.5) * 76, 56 + Math.random() * 18);
        }
      }

      const shadowScale = clamp(1 + rootY * 0.012, 0.65, 1.15);
      this.shadow.setAttribute("cx", walkMode ? (this.facing > 0 ? "92" : "128") : "110");
      this.shadow.setAttribute("rx", ((walkMode ? 62 : 64) * shadowScale).toFixed(1));
      this.shadow.setAttribute("opacity", (0.16 * shadowScale).toFixed(2));

      const flipX = walkMode && this.facing > 0 ? -1 : 1;
      const sxRoot = rootScaleX * flipX;
      this.root.setAttribute(
        "transform",
        `translate(${rootX.toFixed(1)}, ${rootY.toFixed(1)}) translate(110, 192) scale(${sxRoot.toFixed(3)}, ${rootScaleY.toFixed(3)}) translate(-110, -192)`
      );
      this.tagText.setAttribute("transform", flipX < 0 ? "scale(-1, 1)" : "");

      if (sleepFlat) {
        this.quadWalk.setAttribute("opacity", "0");
        this.tailGroup.setAttribute("opacity", "1");
        this.bodyGroup.setAttribute("opacity", "1");
        this.bodyGroup.setAttribute("transform", "translate(110, 192) scale(1.26, 0.52) translate(-110, -192)");
        this.haunchLGroup.setAttribute("opacity", "1");
        this.haunchRGroup.setAttribute("opacity", "1");
        this.hindPawL.setAttribute("opacity", "0");
        this.hindPawR.setAttribute("opacity", "0");
        this.sleepPaws.setAttribute("opacity", "1");
        this.pawL.setAttribute("opacity", "0");
        this.pawR.setAttribute("opacity", "0");
        this.collarGroup.setAttribute("transform", "translate(0, 29)");
      } else if (walkMode) {
        // Quadruped side-view walk: hide sitting body/arms/paws/tail, animate 4 grounded diagonal-gait legs
        this.quadWalk.setAttribute("opacity", "1");
        this.tailGroup.setAttribute("opacity", "0");
        this.bodyGroup.setAttribute("opacity", "0");
        this.sleepPaws.setAttribute("opacity", "0");
        this.pawL.setAttribute("opacity", "0");
        this.pawR.setAttribute("opacity", "0");
        const pitch = Math.sin(walkPhase) * 2.2;
        this.quadTorso.setAttribute(
          "transform",
          `translate(0, ${walkBounce.toFixed(1)}) rotate(${pitch.toFixed(2)} 136 148)`
        );
        // True diagonal gait: Pair A (Front-Left + Hind-Right) vs Pair B (Front-Right + Hind-Left)
        const sA = Math.sin(walkPhase);
        const liftA = Math.max(0, Math.cos(walkPhase)) * 7.5;
        const sB = -sA;
        const liftB = Math.max(0, -Math.cos(walkPhase)) * 7.5;
        this.quadLegFL.setAttribute("transform", `translate(${(104 - sA * 4).toFixed(1)}, ${(158 + walkBounce * 0.5 - liftA).toFixed(1)}) rotate(${(sA * 24).toFixed(1)})`);
        this.quadLegHR.setAttribute("transform", `translate(${(166 - sA * 4).toFixed(1)}, ${(158 + walkBounce * 0.5 - liftA).toFixed(1)}) rotate(${(sA * 24).toFixed(1)})`);
        this.quadLegFR.setAttribute("transform", `translate(${(116 - sB * 4).toFixed(1)}, ${(158 + walkBounce * 0.5 - liftB).toFixed(1)}) rotate(${(sB * 24).toFixed(1)})`);
        this.quadLegHL.setAttribute("transform", `translate(${(155 - sB * 4).toFixed(1)}, ${(158 + walkBounce * 0.5 - liftB).toFixed(1)}) rotate(${(sB * 24).toFixed(1)})`);
        // Place circular green badge cleanly on the side flank of the horizontal torso
        this.collarGroup.setAttribute("transform", `translate(30, ${(-10 + walkBounce).toFixed(1)})`);
      } else {
        this.quadWalk.setAttribute("opacity", "0");
        this.tailGroup.setAttribute("opacity", "1");
        this.bodyGroup.setAttribute("opacity", "1");
        this.bodyGroup.setAttribute(
          "transform",
          `translate(110, 190) scale(${bodyScaleX.toFixed(3)}, ${bodyScaleY.toFixed(3)}) translate(-110, -190)`
        );
        this.haunchLGroup.setAttribute("opacity", "1");
        this.haunchRGroup.setAttribute("opacity", "1");
        this.hindPawL.setAttribute("opacity", "1");
        this.hindPawR.setAttribute("opacity", "1");
        this.sleepPaws.setAttribute("opacity", "0");
        this.pawL.setAttribute("opacity", "1");
        this.pawR.setAttribute("opacity", "1");
        this.collarGroup.setAttribute("transform", `translate(0, ${((1 - bodyScaleY) * 28).toFixed(1)})`);
      }

      this.headGroup.setAttribute(
        "transform",
        walkMode
          ? `translate(${headX.toFixed(1)}, ${headY.toFixed(1)}) translate(110, 96) scale(0.84) rotate(${headAngle.toFixed(2)}) translate(-110, -96)`
          : `translate(${headX.toFixed(1)}, ${headY.toFixed(1)}) rotate(${headAngle.toFixed(2)} 110 112)`
      );
      this.earL.setAttribute("transform", `rotate(${earLDrop.toFixed(1)} 67 62)`);
      this.earR.setAttribute("transform", `rotate(${earRDrop.toFixed(1)} 153 62)`);

      this.eyesNormal.setAttribute("opacity", showEyes === "normal" ? "1" : "0");
      this.eyesHappy.setAttribute("opacity", showEyes === "happy" ? "1" : "0");
      this.eyesSleep.setAttribute("opacity", showEyes === "sleep" ? "1" : "0");
      this.eyesStars.setAttribute("opacity", String(showStars));
      this.browsSad.setAttribute("opacity", String(showBrowsSad));
      this.tears.setAttribute("opacity", String(showTears));
      this.blushL.setAttribute("opacity", blushOp.toFixed(2));
      this.blushR.setAttribute("opacity", blushOp.toFixed(2));

      if (showEyes === "normal") {
        const px = walkMode ? -2.2 : this.gazeX * 3.4;
        const py = walkMode ? 0.3 : this.gazeY * 2.6;
        this.pupilL.setAttribute("transform", `translate(${px.toFixed(2)}, ${py.toFixed(2)})`);
        this.pupilR.setAttribute("transform", `translate(${px.toFixed(2)}, ${py.toFixed(2)})`);
        const lidH = (blinkAmount * 30).toFixed(1);
        this.lidL.setAttribute("height", lidH);
        this.lidR.setAttribute("height", lidH);
      }

      this.mouthSmile.setAttribute("opacity", mouthMode === "smile" ? "1" : "0");
      this.mouthOpen.setAttribute("opacity", mouthMode === "open" ? "1" : "0");
      this.mouthSad.setAttribute("opacity", mouthMode === "sad" ? "1" : "0");
      this.mouthO.setAttribute("opacity", mouthMode === "o" ? "1" : "0");

      const wRot = Math.sin(t * 2.8) * 1.8;
      this.whiskersL.setAttribute("transform", `rotate(${wRot.toFixed(2)} 65 108)`);
      this.whiskersR.setAttribute("transform", `rotate(${(-wRot).toFixed(2)} 155 108)`);

      this.pawL.setAttribute("transform", `translate(${pawLX.toFixed(1)}, ${pawLY.toFixed(1)}) rotate(${pawLAng.toFixed(1)}) scale(1.02, 1.0)`);
      this.pawR.setAttribute("transform", `translate(${pawRX.toFixed(1)}, ${pawRY.toFixed(1)}) rotate(${pawRAng.toFixed(1)}) scale(1.02, 1.0)`);
      const armLSx = walkMode ? 78 : (pawLY < 146 ? 76 : 75.5);
      const armLSy = walkMode ? 116 : (pawLY < 146 ? 140 : 131);
      const armRSx = walkMode ? 142 : (pawRY < 146 ? 144 : 144.5);
      const armRSy = walkMode ? 116 : (pawRY < 146 ? 140 : 131);
      const armL = buildArmGeom(armLSx, armLSy, pawLX, pawLY, -1);
      const armR = buildArmGeom(armRSx, armRSy, pawRX, pawRY, 1);
      this.armLOut.setAttribute("d", armL.path);
      this.armROut.setAttribute("d", armR.path);
      this.armLFill.setAttribute("d", armL.path);
      this.armRFill.setAttribute("d", armR.path);
      this.armLClip.setAttribute("d", armL.path + " Z");
      this.armRClip.setAttribute("d", armR.path + " Z");
      this.armLStripePaths[0].setAttribute("d", armL.stripes[0]);
      this.armLStripePaths[1].setAttribute("d", armL.stripes[1]);
      this.armRStripePaths[0].setAttribute("d", armR.stripes[0]);
      this.armRStripePaths[1].setAttribute("d", armR.stripes[1]);
      this.armGroup.setAttribute("opacity", sleepFlat || walkMode ? "0" : "1");
      this.pawLPads.setAttribute("opacity", String(pawLPadOp));
      this.pawRPads.setAttribute("opacity", String(pawRPadOp));
      this.pawLToes.setAttribute("opacity", ((1 - pawLPadOp) * 0.95).toFixed(2));
      this.pawRToes.setAttribute("opacity", ((1 - pawRPadOp) * 0.95).toFixed(2));

      if (st !== "recovered") {
        const tc = TONE_COLORS[effectiveTone] || TONE_COLORS.unknown;
        this.tagFill.setAttribute("fill", tc.bg);
        this.tagText.setAttribute("fill", tc.fg);
      }
      if (this.tagText.textContent !== effectiveText) {
        this.tagText.textContent = effectiveText;
      }
      this.tagBody.setAttribute("transform", `translate(${tagDx.toFixed(1)}, 0) rotate(${tagAngle.toFixed(2)})`);
      this.tagShine.setAttribute("opacity", tagShineOpacity.toFixed(2));
      this.tagShine.setAttribute("x", tagShineX.toFixed(1));

      this.keyboard.setAttribute("opacity", String(showKeyboard));
      this.propThought.setAttribute("opacity", String(showThought));
      this.propCode.setAttribute("opacity", String(showCode));
      this.propWave.setAttribute("opacity", String(showWave));
      this.propSweat.setAttribute("opacity", String(showSweat));

      this._updateParticles(dt);
      if (!this.isStatic) {
        this._raf = requestAnimationFrame(this._loop);
      }
    }
  }

  window.CatRig = CatRig;
  window.CAT_PALETTES = PALETTES;
})();
