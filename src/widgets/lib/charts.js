// Inline SVG charts (no library): horizontal bar rows and a stacked column timeline.
// Labels and figures are HTML text, so they stay readable at any width and to screen
// readers; the SVG only draws the bars and is aria-hidden.
import { h, svg } from './dom.js';

/**
 * barRows([{ label, value, bad? }], { unit, empty }) — one row per entry, longest bar = max.
 * `bad` (errors) is drawn in red over the start of the bar.
 */
export function barRows(rows, { unit = '', empty = 'Nothing yet.', caption } = {}) {
  if (!rows.length) return h('div', { class: 'chart-empty' }, empty);
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h(
    'ul',
    { class: 'bars', 'aria-label': caption },
    rows.map((r) => {
      const w = (r.value / max) * 100;
      const bad = Math.min(r.bad ?? 0, r.value);
      return h(
        'li',
        { class: 'bar-row' },
        h('span', { class: 'bar-label mono clamp1', title: r.label }, r.label),
        svg(
          'svg',
          {
            class: 'bar-svg',
            viewBox: '0 0 100 8',
            preserveAspectRatio: 'none',
            'aria-hidden': 'true',
          },
          svg('rect', { class: 'bar-track', x: 0, y: 0, width: 100, height: 8, rx: 1 }),
          svg('rect', { class: 'bar-ok', x: 0, y: 0, width: w, height: 8, rx: 1 }),
          bad
            ? svg('rect', { class: 'bar-bad', x: 0, y: 0, width: (bad / max) * 100, height: 8 })
            : null,
        ),
        h(
          'span',
          { class: 'bar-value' },
          `${r.value}${unit ? ` ${unit}` : ''}`,
          bad ? h('span', { class: 't-bad' }, ` · ${bad} err`) : null,
        ),
      );
    }),
  );
}

/**
 * timeline([{ label, ok, bad }], { caption }) — stacked columns (ok below, errors on top),
 * oldest first, with the first, middle and last labels under the axis.
 */
export function timeline(buckets, { caption, height = 64 } = {}) {
  const max = Math.max(1, ...buckets.map((b) => b.ok + b.bad));
  const W = 10;
  const cols = buckets.map((b, i) => {
    const okH = (b.ok / max) * height;
    const badH = (b.bad / max) * height;
    return svg(
      'g',
      null,
      svg('title', null, `${b.label}: ${b.ok + b.bad} calls${b.bad ? `, ${b.bad} failed` : ''}`),
      svg('rect', {
        class: 'bar-hit',
        x: i * W,
        y: 0,
        width: W,
        height,
      }),
      okH
        ? svg('rect', { class: 'bar-ok', x: i * W + 1, y: height - okH, width: W - 2, height: okH })
        : null,
      badH
        ? svg('rect', {
            class: 'bar-bad',
            x: i * W + 1,
            y: height - okH - badH,
            width: W - 2,
            height: badH,
          })
        : null,
    );
  });
  const pick = [0, Math.floor((buckets.length - 1) / 2), buckets.length - 1];
  return h(
    'figure',
    { class: 'timeline', role: 'img', 'aria-label': caption },
    svg(
      'svg',
      {
        class: 'timeline-svg',
        viewBox: `0 0 ${buckets.length * W} ${height}`,
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      },
      svg('line', {
        class: 'axis',
        x1: 0,
        x2: buckets.length * W,
        y1: height - 0.5,
        y2: height - 0.5,
      }),
      cols,
    ),
    h(
      'div',
      { class: 'timeline-axis', 'aria-hidden': 'true' },
      pick.map((i) => h('span', null, buckets[i]?.label ?? '')),
    ),
  );
}
