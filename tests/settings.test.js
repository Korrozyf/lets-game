const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { join } = require('node:path');
require('../core.js');
const Core = globalThis.LetsGameCore;

const source = readFileSync(join(__dirname, '../settings.js'), 'utf8');
const controls = ['#saveButton', '#startButton', '#resetButton', '#addTeamButton'];

function loadDraft() {
  let resolveSettings;
  let rejectSettings;
  const pendingSettings = new Promise((resolve, reject) => {
    resolveSettings = resolve;
    rejectSettings = reject;
  });
  const nodes = {};
  const writes = [];
  let confirmations = 0;
  const context = {
    LetsGameCore: Core,
    chrome: {
      runtime: { sendMessage: async (message) => { writes.push(message); return { ok: true }; } },
      storage: { local: { get: () => pendingSettings } }
    },
    window: { confirm: () => { confirmations += 1; return true; } },
    document: { querySelector: (selector) => (nodes[selector] = {
      addEventListener(name, callback) { this[name] = callback; },
      replaceChildren() {},
      dataset: {}
    }) },
    console: { error() {} }
  };
  runInNewContext(source, context, { filename: 'settings.js' });
  return { nodes, writes, confirmations: () => confirmations, resolveSettings, rejectSettings };
}

function checkReadOnly(draft) {
  for (const selector of controls) {
    assert.equal(draft.nodes[selector].disabled, true, `${selector} must be disabled`);
    // Even a dispatched event that bypasses the disabled attribute is guarded.
    draft.nodes[selector].click();
  }
  assert.deepEqual(draft.writes, []);
  assert.equal(draft.confirmations(), 0);
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test('team editing is blocked until storage returns the team list and revision', async () => {
  const draft = loadDraft();
  checkReadOnly(draft);
  draft.resolveSettings({ [Core.STORAGE_KEY]: { teams: [], scores: {}, teamsRevision: 4 } });
  await settled();
  assert.equal(draft.nodes['#saveButton'].disabled, false);
  assert.equal(draft.nodes['#startButton'].disabled, true);
  draft.nodes['#saveButton'].click();
  assert.equal(draft.writes[0].teamsRevision, 4);
});

test('a failed load never enables settings mutations or changes the existing teams', async () => {
  const draft = loadDraft();
  draft.rejectSettings(new Error('Simulated read failure'));
  await settled();
  checkReadOnly(draft);
  assert.match(draft.nodes['#saveStatus'].textContent, /Could not load team settings/);
});
