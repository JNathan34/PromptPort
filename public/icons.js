const paths = {
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  concealed:
    'M3 3l18 18M9 5.5Q10 5 12 5c6.4 0 10 7 10 7s-1 2-3 3.8M6 7Q3 9 2 12s3.6 7 10 7q3 0 5-1.5M10 10a3 3 0 0 0 4 4',

  sun: 'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19',
  moon: 'M21 13.4A9.3 9.3 0 0 1 10.6 3 9.2 9.2 0 1 0 21 13.4Z',
  sidebar: 'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM9 4v16',
  bars: 'M5 19v-7M12 19V4M19 19V8',
  trend: 'M3 17l6-8 5 5 7-10',

  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  overview:
    'M5 3h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2V5q0-2 2-2zM16 3h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2V5q0-2 2-2ZM5 14h3q2 0 2 2v3q0 2-2 2H5q-2 0-2-2v-3q0-2 2-2zm11 0h3q2 0 2 2v3q0 2-2 2h-3q-2 0-2-2v-3q0-2 2-2Z',
  key: 'M14 14a6 6 0 1 0-4-4l-7 7v4h4v-3h3v-2zM16 8h.1',
  connect: 'M10 13a5 5 0 0 0 7 .5l3-3a5 5 0 0 0-7-7L11 5.5M14 11a5 5 0 0 0-7-.5l-3 3a5 5 0 0 0 7 7l2-2',
  settings:
    'M3 6h3m5 0h10M3 18h10m5 0h3M6 6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M13 18a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5',
  refresh: 'M20 10a8 8 0 0 0-14-3L4 10m0-6v6h6m-6 4a8 8 0 0 0 14 3l2-3m0 6v-6h-6',
  plus: 'M5 12h14M12 5v14',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  meter: 'M3 17a10 10 0 1 1 18 0M12 14l5-6M10 16a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  account: 'M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h.1M7 17h.1',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  send: 'M3 3l18 9-18 9 3-9zM6 12h14',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15 15l6 6',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2',
  code: 'M8 7l-5 5 5 5m8-10 5 5-5 5M14 4l-4 16',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v1',
  theme: 'M12 3a9 9 0 1 1 0 18 9 9 0 1 1 0-18v18',
  messages: 'M21 14a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3zM7 8h10M7 12h6',
  tokens: 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
};
export function icons(container) {
  for (const slot of container.querySelectorAll('[data-icon]')) {
    const path = paths[slot.dataset.icon];
    slot.setAttribute('aria-hidden', 'true');
    slot.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  }
}
