(() => {
  'use strict';

  const Core = globalThis.LetsGameCore;
  const api = globalThis.browser || globalThis.chrome;
  const podium = document.querySelector('#podium');
  const replay = document.querySelector('#replayButton');
  const status = document.querySelector('#podiumStatus');
  const medals = ['🥇', '🥈', '🥉'];
  const placeNames = ['First place', 'Second place', 'Third place'];
  const scoreFormatter = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
  function setStatus(message, type = 'pending') {
    status.dataset.type = type;
    status.textContent = message;
  }

  function render(state) {
    podium.replaceChildren();
    for (const place of Core.createPodium(state.teams, state.scores)) {
      const column = document.createElement('section');
      column.className = `podium-column rank-${place.rank}`;
      column.setAttribute('aria-label', placeNames[place.rank - 1]);

      const medal = document.createElement('span');
      medal.className = 'podium-medal';
      medal.setAttribute('aria-hidden', 'true');
      medal.textContent = medals[place.rank - 1];
      const badge = document.createElement('span');
      badge.className = 'podium-place';
      badge.textContent = String(place.rank);
      const label = document.createElement('h2');
      label.textContent = placeNames[place.rank - 1];
      label.style.cssText = 'margin:0 0 6px;font-size:14px;';
      column.append(medal, badge, label);

      if (place.teams.length) {
        const score = document.createElement('p');
        score.className = 'podium-score';
        score.textContent = `${scoreFormatter.format(place.score)} ${Math.abs(place.score) === 1 ? 'point' : 'points'}`;
        const list = document.createElement('div');
        list.className = 'podium-team-list';
        for (const team of place.teams) {
          const item = document.createElement('div');
          item.className = 'podium-team';
          item.style.setProperty('--team-color', team.color);
          item.style.setProperty('--team-ink', Core.readableInk(team.color));
          const emoji = document.createElement('span');
          emoji.className = 'podium-team-emoji';
          emoji.textContent = team.emoji;
          emoji.setAttribute('aria-hidden', 'true');
          const name = document.createElement('span');
          name.textContent = team.name;
          item.append(emoji, name);
          list.append(item);
        }
        column.append(score, list);
      } else {
        const empty = document.createElement('p');
        empty.className = 'podium-empty';
        empty.textContent = 'No teams in this place';
        column.append(empty);
      }
      podium.append(column);
    }
  }

  replay.addEventListener('click', async () => {
    if (replay.disabled || !window.confirm('Play again and reset all scores to zero? Your teams will be kept.')) return;
    replay.disabled = true;
    setStatus('Resetting scores…');
    try {
      const response = await api.runtime.sendMessage({ type: Core.MESSAGE_TYPES.startNewGame });
      if (!response?.ok || !response.state) throw new Error(response?.error || 'Could not confirm the reset.');
      window.location.assign('game.html');
    } catch (error) {
      console.error('Could not confirm the score reset', error);
      setStatus('Could not confirm the reset. You are still on the podium. Check the scores or try again.', 'error');
      replay.disabled = false;
      replay.focus();
    }
  });

  api.storage.local.get(Core.STORAGE_KEY).then((stored) => {
    render(Core.normalizeState(stored[Core.STORAGE_KEY]));
    replay.disabled = false;
    setStatus('');
  }).catch((error) => {
    console.error('Could not load the podium', error);
    setStatus('Could not load the podium. Reload this page to try again.', 'error');
  });
})();
