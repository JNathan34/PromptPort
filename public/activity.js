const numbers = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumSignificantDigits: 3 });
const date = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', day: 'numeric', month: 'short' });
const day = (row) => date.format(new Date(row.day + 'T00:00:00Z'));
const node = (tag, cls, text) => {
  const item = document.createElement(tag);
  if (cls) item.className = cls;
  if (text != null) item.textContent = text;
  return item;
};

function svgNode(tag, attrs) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) item.setAttribute(name, value);
  return item;
}

// The sample points sit on the same centres as the bars and the keyboard slider.
// Limit slopes at peaks so the curve can never suggest a higher or negative total.
function trend(values, max) {
  const step = 1000 / values.length;
  const x = (i) => (i + 0.5) * step;
  const y = (i) => 200 * (1 - values[i] / max);
  function slope(i) {
    if (i === 0) return y(1) - y(0);
    if (i === values.length - 1) return y(i) - y(i - 1);
    const a = y(i) - y(i - 1),
      b = y(i + 1) - y(i);
    return a * b > 0 ? (2 * a * b) / (a + b) : 0;
  }
  let d = 'M' + x(0) + ' ' + y(0);
  for (let i = 1; i < values.length; i++) {
    d +=
      'C' +
      [x(i - 1) + step / 3, y(i - 1) + slope(i - 1) / 3, x(i) - step / 3, y(i) - slope(i) / 3, x(i), y(i)].join(
        ' '
      );
  }
  const chart = svgNode('svg', { class: 'trend', 'aria-hidden': true, width: '100%', height: '100%' });
  const curve = svgNode('svg', { viewBox: '0 0 1000 200', preserveAspectRatio: 'none', overflow: 'visible' });
  const shade = svgNode('linearGradient', { id: 'activity-shade', x1: 0, x2: 0, y1: 0, y2: 1 });
  shade.append(
    svgNode('stop', { offset: 0, 'stop-color': 'currentColor', 'stop-opacity': 0.14 }),
    svgNode('stop', { offset: 1, 'stop-color': 'currentColor', 'stop-opacity': 0.01 })
  );
  curve.append(
    shade,
    svgNode('path', { d: d + 'V200H' + x(0) + 'Z', fill: 'url(#activity-shade)' }),
    svgNode('path', {
      d,
      stroke: 'currentColor',
      fill: 'none',
      'vector-effect': 'non-scaling-stroke',
      'stroke-width': 2.25,
      'stroke-linecap': 'round',
    })
  );
  const rule = svgNode('line', {
    y1: 0,
    y2: '100%',
    stroke: 'currentColor',
    'stroke-opacity': 0.4,
    'stroke-dasharray': '4 4',
  });
  const point = svgNode('circle', { r: 5, 'stroke-width': 2, fill: 'currentColor' });
  chart.append(curve, rule, point);
  return {
    chart,
    select(i) {
      const cx = x(i) / 10 + '%';
      rule.setAttribute('x1', cx);
      rule.setAttribute('x2', cx);
      point.setAttribute('cx', cx);
      point.setAttribute('cy', y(i) / 2 + '%');
    },
  };
}

export function activityPanel(root) {
  const find = (id) => root.querySelector('#' + id);
  const period = find('period'),
    box = find('activity');
  const requests = find('requests-chart'),
    tokens = find('tokens-chart');
  const toggle = find('chart-type');
  let showBars = false;
  try {
    showBars = localStorage.getItem('promptport.chart') === 'bars';
  } catch {}
  function labelToggle() {
    toggle.dataset.mode = showBars ? 'bars' : 'line';
    toggle.title = showBars ? 'Show line chart' : 'Show bar chart';
    toggle.setAttribute('aria-label', toggle.title);
  }
  labelToggle();
  toggle.onclick = () => {
    showBars = !showBars;
    labelToggle();
    try {
      localStorage.setItem('promptport.chart', toggle.dataset.mode);
    } catch {}
    render();
  };
  let rows = [],
    useTokens = false,
    selected;
  const value = (r) => (useTokens ? r.reported + r.estimated : r.requests);
  const count = (v, estimated) => (estimated ? '~' : '') + numbers.format(v);

  function render() {
    if (!rows.length) return;
    const data = rows.slice(-Number(period.value));
    const total = data.reduce((n, row) => n + value(row), 0);
    const metric = useTokens ? 'tokens' : 'requests';
    const estimated = useTokens && data.some((r) => r.estimated);
    const summary = node('div', 'activity-summary');
    summary.append(
      node('strong', null, count(total, estimated) + ' ' + metric),
      node('span', null, day(data[0]) + ' – ' + day(data.at(-1)))
    );
    box.replaceChildren(summary);
    toggle.disabled = !total;
    if (!total) {
      box.append(
        node(
          'p',
          'no-activity',
          useTokens
            ? 'No tokens recorded for these dates.'
            : 'No completed app requests in this period. Test prompts are excluded.'
        )
      );
      return;
    }
    const active = node('span', 'selection');
    summary.append(active);
    const plot = node('div', 'plot'),
      grid = node('div', 'grid-lines');
    const peak = Math.max(...data.map(value));
    const scale = Math.pow(10, Math.max(0, Math.floor(Math.log10(peak)) - 1));
    const max = Math.ceil(peak / (4 * scale)) * 4 * scale;
    for (let i = 4; i >= 0; i--) grid.append(node('span', null, compact.format((i * max) / 4)));
    const bars = node('div', 'bars'),
      labels = node('div', 'dates');
    grid.setAttribute('aria-hidden', 'true');
    bars.setAttribute('aria-hidden', 'true');
    labels.setAttribute('aria-hidden', 'true');
    for (const [index, row] of data.entries()) {
      if (showBars) {
        const slot = node('div', 'bar-slot');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('width', '100%');
        svg.setAttribute('height', value(row) ? Math.max(1, (value(row) / max) * 100) + '%' : '0');
        svg.setAttribute('focusable', 'false');
        const rect = document.createElementNS(svg.namespaceURI, 'rect');
        rect.setAttribute('width', '100%');
        rect.setAttribute('height', '100%');
        svg.append(rect);
        slot.append(svg);
        bars.append(slot);
      }
      const label = node('span');
      label.append(node('span', 'full-date', day(row)), node('span', 'short-date', row.day.slice(8)));
      if (data.length > 7 && index % 5 !== 2) label.className = 'skip';
      labels.append(label);
    }
    const line = showBars ? null : trend(data.map(value), max);
    if (line) bars.replaceChildren(line.chart);
    const control = node('input', 'chart-control');
    control.type = 'range';
    control.min = 0;
    control.max = data.length - 1;
    control.setAttribute('aria-label', 'Daily ' + metric + ' in UTC');
    control.value =
      selected && data.some((r) => r.day === selected)
        ? data.findIndex((r) => r.day === selected)
        : data.length - 1;
    const highlight = () => {
      const i = Number(control.value),
        row = data[i];
      selected = row.day;
      const description = day(row) + ' · ' + count(value(row), useTokens && row.estimated) + ' ' + metric;
      active.textContent = description;
      control.setAttribute('aria-valuetext', description.replace('~', 'approximately '));
      if (line) line.select(i);
      else for (const [n, slot] of [...bars.children].entries()) slot.classList.toggle('selected', n === i);
    };
    control.oninput = highlight;
    control.onpointermove = (e) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const { left, width } = bars.getBoundingClientRect();
      control.value = Math.floor(((e.clientX - left) / width) * data.length);
      highlight();
    };
    highlight();
    plot.append(grid, bars, labels, control);
    box.append(plot);
  }
  function setMetric(use) {
    useTokens = use;
    requests.setAttribute('aria-pressed', String(!use));
    tokens.setAttribute('aria-pressed', String(use));
    render();
  }
  period.onchange = render;
  requests.onclick = () => setMetric(false);
  tokens.onclick = () => setMetric(true);
  return (data) => {
    if (JSON.stringify(data) === JSON.stringify(rows)) return;
    rows = data;
    render();
  };
}
