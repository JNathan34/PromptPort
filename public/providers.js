const unavailable = {
  gemini: {
    reason: 'Google doesn’t support sharing your Gemini allowance with PromptPort.',
    docs: 'https://aistudio.google.com/docs/google-ai-plan-in-other-apps',
  },
  claude: {
    reason: 'Anthropic doesn’t let PromptPort use Claude subscriptions for API calls.',
    docs: 'https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use',
  },
};

function providerLogo(provider) {
  const image = document.createElement('img');
  image.className = 'provider-logo';
  image.alt = '';
  image.width = image.height = 22;
  image.src = '/' + (provider === 'codex' ? 'chatgpt' : provider) + '.svg';
  return image;
}

export function providerPanel({ state, current, switchProfile, signal }) {
  const get = (id) => document.getElementById(id);
  const menu = get('providers-dialog'),
    list = get('provider-list');
  const { label, available } = state.providers[current.provider];
  for (const id of ['provider-title', 'model-provider']) get(id).before(providerLogo(current.provider));
  get('provider-title').textContent = label;
  const keyHint = () => {
    get('app-key-help').textContent = available
      ? 'Keys created here use ' + label + ' on the “' + current.name + '” profile.'
      : 'This profile is inactive. You can still export past usage and revoke old keys.';
    if (available) get('settings-profile').textContent = current.name;
  };

  function explain(row) {
    menu.close();
    const focus = () => {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'center' });
    };
    if (location.hash === '#security') focus();
    else {
      window.addEventListener('hashchange', focus, { once: true, signal });
      location.hash = 'security';
    }
  }

  for (const button of document.querySelectorAll('[data-providers]')) {
    button.onclick = () => {
      get('providers-error').textContent = '';
      menu.showModal();
    };
  }
  get('providers-close').onclick = get('provider-settings').onclick = () => menu.close();
  for (const [provider, meta] of Object.entries(state.providers)) {
    const settings = document.createElement('div');
    settings.className = 'model-source';
    settings.id = 'source-' + provider;
    const name = document.createElement('strong');
    name.textContent = meta.label;
    const description = document.createElement('div');
    description.className = 'source-description';
    settings.append(providerLogo(provider), name, description);
    get('model-sources').append(settings);

    const row = document.createElement('div');
    const button = document.createElement('button');
    const title = document.createElement('span'),
      hint = document.createElement('small');
    const action = document.createElement('span');
    button.className = 'sub';
    button.dataset.provider = provider;
    title.textContent = meta.label;
    title.append(hint);
    button.append(providerLogo(provider), title, action);
    row.append(button);
    list.append(row);

    if (meta.available) {
      const selected = current.provider === provider;
      const target = selected ? current : state.profiles.find((p) => p.provider === provider);
      hint.textContent = 'API keys · Codex allowance';
      action.textContent = selected ? 'Current' : 'Open';
      if (selected) button.setAttribute('aria-current', 'true');
      button.onclick = async () => {
        try {
          if (!target) throw Error('Choose a ChatGPT profile in Settings.');
          menu.close();
          if (!selected) await switchProfile(target.id, true);
          else location.hash = 'overview';
          get('account-link')?.scrollIntoView({ block: 'nearest' });
        } catch (e) {
          get(menu.open ? 'providers-error' : 'notice').textContent = e.message;
        }
      };
      const edit = document.createElement('button');
      edit.className = 'sub compact-btn';
      settings.append(edit);
      if (!selected) {
        description.textContent = 'Switch to your ChatGPT profile to manage models.';
        edit.textContent = 'Switch profile';
        edit.onclick = () => button.click();
        continue;
      }
      const profile = document.createElement('span'),
        saved = document.createElement('span');
      profile.id = 'settings-profile';
      saved.id = 'settings-model';
      saved.textContent = 'Checking default…';
      description.append(profile, ' · ', saved);
      // Connect and Settings share the same editor, so model, effort and test results
      // stay in sync across navigation without a second catalog request.
      const editor = get('models');
      const next = editor.nextElementSibling;
      const slot = document.createElement('div');
      slot.id = 'model-editor';
      slot.hidden = true;
      settings.after(slot);
      edit.setAttribute('aria-controls', slot.id);
      edit.setAttribute('aria-expanded', 'false');
      edit.textContent = 'Edit models';
      const placeEditor = () => {
        if (location.hash === '#security' && !slot.hidden) slot.append(editor);
        else if (editor.parentNode === slot) next.before(editor);
      };
      edit.onclick = () => {
        slot.hidden = !slot.hidden;
        edit.setAttribute('aria-expanded', String(!slot.hidden));
        edit.textContent = slot.hidden ? 'Edit models' : 'Hide models';
        placeEditor();
      };
      window.addEventListener('hashchange', placeEditor, { signal });
      continue;
    }

    const { reason, docs } = unavailable[provider];
    const info = document.createElement('a');
    info.href = docs;
    info.target = '_blank';
    info.rel = 'noopener noreferrer';
    info.textContent = 'Learn why';
    info.setAttribute('aria-label', 'Learn why ' + meta.label + ' is unavailable');
    description.append(reason, ' ', info);
    settings.tabIndex = -1;
    settings.setAttribute('role', 'group');
    settings.setAttribute('aria-label', meta.label + ' models');
    const badge = document.createElement('span');
    badge.className = 'tag';
    badge.textContent = 'Unavailable';
    settings.append(badge);
    hint.textContent = 'API keys unavailable';
    action.textContent = 'Details';
    button.onclick = () => explain(settings);
  }
  keyHint();

  if (!available) {
    get('open-key').hidden = true;
    get('status').textContent = 'Inactive';
    get('provider-help').textContent =
      'Older ' + label + ' keys are inactive. You can remove the saved key and export past usage.';
    get('allowance-title').textContent = 'Previous connection';
    get('usage-body').textContent = 'Past activity is still available. This profile cannot send requests.';
    get('integration').querySelector('header p').textContent =
      'This profile is inactive. Choose a ChatGPT profile to connect an app.';
    for (const section of document.querySelectorAll('#integration > :not(header)')) section.hidden = true;
    get('key-filter').value = 'all';
    get('key-filter').querySelector('[value="active"]').textContent = 'Inactive';
    get('activeKeys').previousElementSibling.textContent = 'Inactive keys';
    get('disconnect').textContent = 'Remove saved key';
  }
  return keyHint;
}
