// This document is sandboxed without a same-origin allowance or network access.
// Only the opener of this private message channel can read or write the terminal.
if (parent !== window) {
  const host = document.getElementById('terminal');
  const channel = new MessageChannel();
  const send = (data) => channel.port1.postMessage(data);
  const open = (event, uri) => {
    const url = URL.parse(uri);
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      ![
        'claude.ai',
        'anthropic.com',
        'console.anthropic.com',
        'platform.claude.com',
        'code.claude.com',
      ].includes(url.hostname)
    )
      return;
    window.open(url.href, '_blank', 'noopener,noreferrer');
  };
  const term = new Terminal({
    cursorBlink: true,
    fontSize: innerWidth < 530 ? 12 : 14,
    fontFamily: 'Consolas, "Liberation Mono", monospace',
    theme: { background: '#151515', foreground: '#efefef' },
    scrollback: 1000,
    allowProposedApi: false,
    linkHandler: { activate: open },
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon(open));
  term.open(host);
  term.onData((input) => send({ input }));
  const resize = () => {
    const size = fit.proposeDimensions();
    if (!size) return;
    const cols = Math.min(320, Math.max(20, size.cols));
    const rows = Math.min(120, Math.max(6, size.rows));
    term.resize(cols, rows);
    send({ cols, rows });
  };
  channel.port1.onmessage = ({ data }) => {
    if (data.focus) term.focus();
    if (typeof data.output === 'string')
      term.write(Uint8Array.from(atob(data.output), (c) => c.charCodeAt(0)));
  };
  parent.postMessage('terminal-ready', '*', [channel.port2]);
  new ResizeObserver(resize).observe(host);
  resize();
  term.focus();
}
