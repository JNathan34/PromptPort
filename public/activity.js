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

export function activityPanel(root) {
  const find = (id) => root.querySelector('#' + id);
  const period = find('period'),
    box = find('activity');
  const requests = find('requests-chart'),
    tokens = find('tokens-chart');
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
      const label = node('span');
      label.append(node('span', 'full-date', day(row)), node('span', 'short-date', row.day.slice(8)));
      if (data.length > 7 && index % 5 !== 2) label.className = 'skip';
      labels.append(label);
    }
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
      for (const [n, slot] of [...bars.children].entries()) slot.classList.toggle('selected', n === i);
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
