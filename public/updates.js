const messages = {
  checking: ['Checking GitHub…', 'Verifying the latest stable release.'],
  preparing: ['Preparing the update…', 'Verifying the downloaded files before restarting.'],
  waiting: ['Finishing current requests…', 'New requests will be able to connect after the restart.'],
  restarting: ['Restarting PromptPort…', 'This page will reconnect automatically.'],
};
const interval = 6 * 60 * 60 * 1000;

export function updatePanel(api, signal, initialVersion) {
  const get = (id) => document.getElementById(id);
  const check = get('check-updates'),
    install = get('install-update'),
    dot = get('update-dot');
  let timer,
    status,
    pending = false,
    installing = false,
    failures = 0;
  get('installed-version').textContent = 'Running v' + initialVersion;
  dot.hidden = true;
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    dot.hidden = true;
  });

  function say(title, detail, error = false) {
    const heading = get('update-status'),
      note = get('update-detail');
    if (heading.textContent !== title) heading.textContent = title;
    if (note.textContent !== detail) note.textContent = detail;
    note.hidden = !detail;
    note.classList.toggle('error', error);
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(), ms);
  }
  function render(s) {
    const { current, latest, checkedAt, result, mode, phase, error } = s;
    const enabled = mode === 'auto' || mode === 'manual';
    const available = enabled && latest?.available;
    const busy = phase !== 'idle';
    if (current !== initialVersion && installing && !busy) {
      location.reload();
      return;
    }
    get('updates').dataset.phase = busy && phase !== 'checking' ? 'busy' : phase;
    get('installed-version').textContent = 'Running v' + current;
    get('installed-version').dataset.connected = String(!!latest && !available && !error);
    get('update-actions').hidden = !enabled;
    get('update-checked').hidden = !enabled || !checkedAt;
    if (checkedAt) {
      get('update-checked').textContent =
        (error ? 'Last attempt ' : 'Last checked ') +
        new Date(checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) +
        (mode === 'manual' ? ' · Manual checks' : ' · Stable releases');
    }
    dot.hidden = !available;
    get('release-info').hidden = !available;
    check.disabled = install.disabled = busy;
    install.hidden = !available || !latest.compatible;
    if (available) {
      get('release-summary').textContent = latest.notes;
      get('release-link').href = 'https://github.com/JNathan34/PromptPort/releases/tag/v' + latest.version;
      install.querySelector('span').textContent = 'Update to v' + latest.version;
    }
    if (busy) {
      say(...messages[phase]);
      schedule(phase === 'waiting' ? 1200 : 550);
      return;
    }
    installing = false;
    if (!enabled) {
      if (mode === 'standalone')
        say('Updates unavailable', 'Start PromptPort with npm start to enable updates.');
      else say('Updates turned off', 'The server owner has disabled release checks and installation.');
      return;
    }
    if (error) say('Update check failed', error, true);
    else if (result && !result.ok && (!latest || result.version === latest.version))
      say('Update to v' + result.version + ' did not finish', result.message, true);
    else if (available) {
      say(
        'Version ' + latest.version + ' is available',
        latest.compatible
          ? 'Signature verified. PromptPort will finish current requests, back up its database and restart briefly.'
          : 'This release needs a new runtime. Rebuild the server using the installation guide.'
      );
    } else if (latest) {
      const updated = result?.ok && result.version === current;
      say(
        latest.version === current ? 'You’re up to date' : 'Ahead of the latest stable release',
        updated
          ? 'Successfully installed v' + current + ' on ' + new Date(result.at).toLocaleString() + '.'
          : ''
      );
    } else if (result?.ok && result.version === current)
      say('Update complete', 'PromptPort restarted successfully.');
    else say('Ready to check for updates', 'Only signed stable releases can be installed here.');
    if (mode === 'auto') schedule(Math.max(60000, interval - (Date.now() - checkedAt) + 1000));
  }
  async function refresh(action) {
    if (pending || signal.aborted) return;
    pending = true;
    clearTimeout(timer);
    check.disabled = install.disabled = true;
    if (action === 'install') installing = true;
    try {
      let next;
      if (action) {
        const body = action === 'install' ? { version: status.latest.version } : {};
        next = await api('updates/' + action, 'POST', body);
      } else {
        next = await api('updates');
        if (
          !signal.aborted &&
          next.mode === 'auto' &&
          next.phase === 'idle' &&
          (!next.checkedAt || Date.now() - next.checkedAt >= interval)
        )
          next = await api('updates/check', 'POST', { automatic: true });
      }
      if (signal.aborted) return;
      failures = 0;
      status = next;
      render(next);
    } catch (e) {
      if (signal.aborted) return;
      const reconnect = installing || (status && status.phase !== 'idle');
      if (reconnect && ++failures < 90) {
        say('Reconnecting to PromptPort…', 'The dashboard will refresh when the server is ready.');
        schedule(1500);
      } else {
        say('Could not refresh update status', e.message, true);
        get('update-actions').hidden = false;
        install.hidden = true;
        check.disabled = false;
        installing = false;
      }
    } finally {
      pending = false;
    }
  }
  check.onclick = () => refresh('check');
  install.onclick = () => refresh('install');
  window.addEventListener(
    'hashchange',
    () => {
      if (location.hash === '#security') void refresh();
    },
    { signal }
  );
  void refresh();
}
