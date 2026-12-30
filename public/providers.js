import { openAgent } from './agents.js';

function providerLogo(provider) {
  const image = document.createElement('img');
  image.className = 'provider-logo';
  image.alt = '';
  image.width = image.height = 22;
  image.src = '/' + (provider === 'codex' ? 'chatgpt' : provider) + '.svg';
  return image;
}

export function providerPanel({ state, current, switchProfile, api, signal }) {
  const get = (id) => document.getElementById(id);
  const menu = get('providers-dialog'),
    list = get('provider-list');
  const { label, available } = state.providers[current.provider];
  for (const id of ['provider-title', 'model-provider']) get(id).before(providerLogo(current.provider));
  get('provider-title').textContent = label;
  get('chatbox-host').textContent = new URL(state.remoteBase || state.base).origin;
  const keyHint = () => {
    get('app-key-help').textContent = available
      ? 'Keys created here use ' + label + ' on the “' + current.name + '” profile.'
      : 'This profile is inactive. You can still export past usage and revoke old keys.';
  };
  keyHint();

  for (const button of document.querySelectorAll('[data-providers]')) {
    button.onclick = () => {
      get('providers-error').textContent = '';
      menu.showModal();
    };
  }
  get('providers-close').onclick = get('provider-settings').onclick = () => menu.close();
  for (const [provider, meta] of Object.entries(state.providers)) {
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
      hint.textContent = 'App keys · Codex allowance';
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
      continue;
    }

    hint.textContent = provider === 'gemini' ? 'Google sign-in · Chat here' : 'Claude Code · Chat here';
    action.textContent = 'Open';
    button.setAttribute('aria-haspopup', 'dialog');
    button.onclick = () => {
      menu.close();
      openAgent({ provider, logo: providerLogo(provider), api, signal, remoteBase: state.remoteBase });
    };
  }

  if (!available) {
    get('open-key').hidden = true;
    get('status').textContent = 'Inactive';
    get('provider-help').textContent =
      'To sign in, open ' + label + ' in Providers. Older app keys for this profile no longer work.';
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
