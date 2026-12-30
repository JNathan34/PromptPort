export function openTerminal(host, action, fail, done) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
  frame.setAttribute('title', 'Interactive Claude Code terminal');
  frame.src = '/terminal.html';
  let port,
    timer,
    dimensions,
    opening = false,
    ready = false,
    closed = false;
  let sending = false,
    offset = 0,
    sequence = 0,
    queued = '',
    idle = Date.now();
  function stop() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(timeout);
    window.removeEventListener('message', connect);
    port?.close();
    queued = '';
    frame.remove();
  }
  function error(message) {
    if (closed) return;
    stop();
    fail(Error(message));
  }
  const timeout = setTimeout(
    () => error('The terminal did not load. Rebuild the dashboard image and try again.'),
    15000
  );
  const controls = document.createElement('div');
  controls.className = 'agent-actions';
  function input(text) {
    if (closed || !ready) return;
    if (queued.length + text.length > 65536)
      return error('Too much text was pasted. Reopen Claude Code and paste a smaller message.');
    idle = Date.now();
    queued += text;
    if (!sending) {
      clearTimeout(timer);
      timer = setTimeout(pump, 16);
    }
  }
  for (const [title, key] of [
    ['Esc', '\x1b'],
    ['↑', '\x1b[A'],
    ['↓', '\x1b[B'],
    ['Enter', '\r'],
  ]) {
    const b = document.createElement('button');
    b.className = 'sub compact-btn';
    b.textContent = title;
    if (title === '↑' || title === '↓')
      b.setAttribute('aria-label', title === '↑' ? 'Up arrow' : 'Down arrow');
    b.onclick = () => {
      input(key);
      port?.postMessage({ focus: true });
    };
    controls.append(b);
  }
  async function pump() {
    if (closed || sending || !ready) return;
    if (Date.now() - idle > 15 * 60000)
      return error('Claude Code closed after 15 minutes of inactivity. Reopen it to continue.');
    sending = true;
    // Prefix every exchange with a sequence number. Retrying a dropped reply
    // cannot paste a sign-in code or submit a message a second time.
    const part = queued.slice(0, 7500).replace(/[\uD800-\uDBFF]$/, '');
    queued = queued.slice(part.length);
    const packet = { ...dimensions, offset, sequence: ++sequence, input: part };
    try {
      let result;
      try {
        result = await action('io', packet);
      } catch (e) {
        if (closed || !(e instanceof TypeError)) throw e;
        result = await action('io', packet);
      }
      if (closed) return;
      offset = result.offset;
      if (result.output) port.postMessage({ output: result.output });
      if (result.overflow) return error('The terminal produced too much output. Reopen Claude Code.');
      if (result.ended) {
        stop();
        done();
        return;
      }
      const delay = result.more || queued ? 5 : Date.now() - idle < 6000 || result.output ? 100 : 450;
      timer = setTimeout(pump, delay);
    } catch (e) {
      error(e.message);
    } finally {
      sending = false;
    }
  }
  function connect(event) {
    if (event.source !== frame.contentWindow || event.data !== 'terminal-ready' || !event.ports[0] || port)
      return;
    port = event.ports[0];
    port.onmessage = async ({ data }) => {
      if (closed) return;
      if (typeof data.input === 'string') return input(data.input);
      if (!Number.isInteger(data.cols) || !Number.isInteger(data.rows)) return;
      dimensions = { cols: data.cols, rows: data.rows };
      if (opening) return;
      opening = true;
      clearTimeout(timeout);
      try {
        await action('start', dimensions);
        if (!closed) {
          ready = true;
          frame.focus();
          port.postMessage({ focus: true });
          void pump();
        }
      } catch (e) {
        error(e.message);
      }
    };
  }
  window.addEventListener('message', connect);
  host.append(frame, controls);
  return stop;
}
