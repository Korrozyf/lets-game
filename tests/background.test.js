const test = require('node:test');
const assert = require('node:assert/strict');
require('../core.js');
const Core = globalThis.LetsGameCore;

let storedState = Core.createDefaultState();
let failNextWrite = false;
const messageListeners = [];
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function makeTeam(id, name, index = 0) {
  return {
    id,
    name,
    emoji: Core.LOGOS[index % Core.LOGOS.length].emoji,
    color: Core.COLORS[index % Core.COLORS.length].hex
  };
}

const extensionApi = {
  runtime: {
    id: 'lets-game-test',
    onMessage: {
      addListener(listener) {
        messageListeners.push(listener);
      }
    }
  },
  storage: {
    local: {
      async get(key) {
        await wait(1);
        return { [key]: structuredClone(storedState) };
      },
      async set(values) {
        await wait(1);
        if (failNextWrite) {
          failNextWrite = false;
          throw new Error('Simulated storage failure');
        }
        storedState = structuredClone(values[Core.STORAGE_KEY]);
      }
    }
  }
};

globalThis.chrome = extensionApi;
require('../background.js');
const onMessage = messageListeners[0];

function sendFromTab(tabId, message) {
  return new Promise((resolve, reject) => {
    try {
      const keepAlive = onMessage(
        message,
        { id: extensionApi.runtime.id, tab: { id: tabId } },
        resolve
      );
      assert.equal(keepAlive, true, 'the listener must keep the async response channel open');
    } catch (error) {
      reject(error);
    }
  });
}

test('concurrent score updates from separate game tabs are serialized and survive a failed write', async () => {
  storedState = Core.createDefaultState();
  const requests = [
    ...Array.from({ length: 40 }, () => sendFromTab(101, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    })),
    ...Array.from({ length: 25 }, () => sendFromTab(202, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    })),
    ...Array.from({ length: 12 }, () => sendFromTab(202, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-2',
      delta: -1
    }))
  ];
  const responses = await Promise.all(requests);

  assert.ok(responses.every((response) => response.ok));
  assert.equal(storedState.scores['team-1'], 65);
  assert.equal(storedState.scores['team-2'], -12);

  failNextWrite = true;
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const failed = await sendFromTab(101, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    });
    assert.equal(failed.ok, false);
    assert.equal(storedState.scores['team-1'], 65);

    const recovered = await sendFromTab(202, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    });
    assert.equal(recovered.ok, true);
    assert.equal(storedState.scores['team-1'], 66);
  } finally {
    console.error = originalConsoleError;
  }
});

test('saveTeams is serialized with score updates and preserves or resets scores as requested', async () => {
  storedState = Core.createDefaultState();
  const teams = [
    { ...storedState.teams[0], name: 'Renamed team' },
    makeTeam('team-3', 'New team', 2)
  ];
  const [beforeSave, saved, afterSave] = await Promise.all([
    sendFromTab(101, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    }),
    sendFromTab(202, {
      type: Core.MESSAGE_TYPES.saveTeams,
      teams,
      teamsRevision: 0,
      resetScores: false
    }),
    sendFromTab(101, {
      type: Core.MESSAGE_TYPES.updateScore,
      teamId: 'team-1',
      delta: 1
    })
  ]);

  assert.ok(beforeSave.ok && saved.ok && afterSave.ok);
  assert.equal(beforeSave.state.scores['team-1'], 1);
  assert.equal(beforeSave.state.teamsRevision, 0);
  assert.equal(saved.state.scores['team-1'], 1);
  assert.deepEqual(saved.state.teams, teams);
  assert.equal(saved.state.teamsRevision, 1);
  assert.equal(afterSave.state.teamsRevision, 1);
  assert.deepEqual(afterSave.state.scores, { 'team-1': 2, 'team-3': 0 });
  assert.deepEqual(storedState, afterSave.state);

  const resetScores = await sendFromTab(202, {
    type: Core.MESSAGE_TYPES.saveTeams,
    teams,
    teamsRevision: saved.state.teamsRevision,
    resetScores: true
  });
  assert.equal(resetScores.ok, true);
  assert.equal(resetScores.state.teamsRevision, 1);
  assert.deepEqual(resetScores.state.scores, { 'team-1': 0, 'team-3': 0 });
  assert.deepEqual(storedState, resetScores.state);
});

test('resetState restores the default teams and clears saved scores', async () => {
  storedState = Core.normalizeState({
    teams: [makeTeam('custom-team', 'Custom team')],
    scores: { 'custom-team': 42 },
    teamsRevision: 7
  });

  const response = await sendFromTab(101, { type: Core.MESSAGE_TYPES.resetState, teamsRevision: 7 });
  const expected = { ...Core.createDefaultState(), teamsRevision: 8 };

  assert.equal(response.ok, true);
  assert.deepEqual(response.state, expected);
  assert.deepEqual(storedState, expected);
});

test('competing saves, a stale start, and a stale reset cannot delete another tab’s new team or score', async () => {
  storedState = Core.createDefaultState();
  delete storedState.teamsRevision; // Simulate a save from 1.4.3.
  const draft = { type: Core.MESSAGE_TYPES.saveTeams, teams: structuredClone(storedState.teams), teamsRevision: 0 };
  const newTeam = makeTeam('new-team', 'New team', 2);
  const [saved, scored, rejected] = await Promise.all([
    sendFromTab(101, { ...draft, teams: [...draft.teams, newTeam] }),
    sendFromTab(101, { type: Core.MESSAGE_TYPES.updateScore, teamId: newTeam.id, delta: 1 }),
    sendFromTab(202, draft)
  ]);
  assert.equal(saved.state.teamsRevision, 1);
  assert.equal(rejected.code, 'team-conflict');
  assert.equal((await sendFromTab(202, { ...draft, resetScores: true })).code, 'team-conflict');
  assert.equal((await sendFromTab(202, { type: Core.MESSAGE_TYPES.resetState, teamsRevision: 0 })).code, 'team-conflict');
  assert.deepEqual(storedState, scored.state);
  assert.equal(storedState.scores[newTeam.id], 1);
});

test('restoring the old team list does not make an older draft current again', async () => {
  storedState = Core.createDefaultState();
  const draft = { type: Core.MESSAGE_TYPES.saveTeams, teams: structuredClone(storedState.teams), teamsRevision: 0 };
  const updated = await sendFromTab(101, { ...draft, teams: [{ ...draft.teams[0], emoji: Core.LOGOS[4].emoji }, draft.teams[1]] });
  const restored = await sendFromTab(101, { ...draft, teamsRevision: updated.state.teamsRevision });
  assert.equal(restored.state.teamsRevision, 2);
  assert.deepEqual(restored.state.teams, draft.teams);
  assert.equal((await sendFromTab(202, { ...draft, teams: [] })).code, 'team-conflict');
});

test('saving or resetting teams without a loaded revision leaves storage untouched', async () => {
  storedState = Core.createDefaultState();
  const snapshot = structuredClone(storedState);
  assert.equal((await sendFromTab(101, { type: Core.MESSAGE_TYPES.saveTeams, teams: [] })).code, 'team-conflict');
  assert.equal((await sendFromTab(101, { type: Core.MESSAGE_TYPES.resetState })).code, 'team-conflict');
  assert.deepEqual(storedState, snapshot);
});

test('duplicate normalized names are rejected before changing teams or resetting scores', async () => {
  storedState = Core.createDefaultState();
  storedState.scores['team-1'] = 9;
  const snapshot = structuredClone(storedState);
  const teams = [makeTeam('one', 'The Stars'), makeTeam('two', '  the STARS  ')];
  for (const resetScores of [false, true]) {
    const response = await sendFromTab(101, { type: Core.MESSAGE_TYPES.saveTeams, teams, teamsRevision: 0, resetScores });
    assert.equal(response.code, 'duplicate-name');
    assert.match(response.error, /unique/);
    assert.deepEqual(storedState, snapshot);
  }
});

test('a score targeting a removed team or overflowing the score range is not acknowledged', async () => {
  storedState = Core.createDefaultState();
  storedState.scores['team-1'] = Number.MAX_SAFE_INTEGER;
  const snapshot = structuredClone(storedState);
  for (const teamId of ['deleted', 'team-1']) {
    assert.equal((await sendFromTab(101, { type: Core.MESSAGE_TYPES.updateScore, teamId, delta: 1 })).code, 'invalid-score-change');
  }
  assert.deepEqual(storedState, snapshot);
});

test('startNewGame resets scores while preserving the saved teams', async () => {
  storedState = Core.normalizeState({
    teams: [makeTeam('custom-1', 'Custom one'), makeTeam('custom-2', 'Custom two', 1)],
    scores: { 'custom-1': 18, 'custom-2': -7 },
    teamsRevision: 12
  });
  const savedTeams = structuredClone(storedState.teams);

  const snapshot = structuredClone(storedState);
  failNextWrite = true;
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const failed = await sendFromTab(202, { type: Core.MESSAGE_TYPES.startNewGame });
    assert.equal(failed.ok, false);
    assert.deepEqual(storedState, snapshot);
  } finally {
    console.error = originalConsoleError;
  }

  const response = await sendFromTab(202, { type: Core.MESSAGE_TYPES.startNewGame });
  const expected = { teams: savedTeams, scores: { 'custom-1': 0, 'custom-2': 0 }, teamsRevision: 12 };

  assert.equal(response.ok, true);
  assert.deepEqual(response.state, expected);
  assert.deepEqual(storedState, expected);
});
