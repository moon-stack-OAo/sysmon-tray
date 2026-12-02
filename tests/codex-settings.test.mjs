import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = ts.createSourceFile(
  'main.ts',
  readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);
const functions = new Set([
  'fillSettingsForm',
  'updateCodexRefreshControl',
  'readCodexRefreshSecs',
  'loadSettingsForm',
  'fillSettingsFormFromApplied',
  'bindSettingsUi',
]);
const code = ts.transpileModule(
  source.statements
    .filter((node) => ts.isFunctionDeclaration(node) && functions.has(node.name?.text))
    .map((node) => node.getText(source))
    .join('\n'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020 } },
).outputText;

function control(values = {}) {
  const listeners = new Map();
  return {
    value: '',
    checked: false,
    disabled: false,
    ...values,
    addEventListener: (name, callback) => listeners.set(name, callback),
    dispatch: (name) => listeners.get(name)?.({ preventDefault() {} }),
  };
}

function fixture(seconds = 120, enabled = true) {
  const codex = control();
  const refresh = control({ value: '120' });
  const form = control();
  const save = control();
  const reset = control();
  const elements = {
    '#setting-codex': codex,
    '#setting-codex-refresh': refresh,
    '#settings-form': form,
    '#btn-save-settings': save,
    '#btn-reset-settings': reset,
  };
  const thresholds = {
    cpuPercent: 90,
    memoryPercent: 90,
    cpuTempCelsius: 85,
    diskPercent: 90,
    gpuPercent: 90,
    cooldownSecs: 60,
  };
  const defaults = {
    alert: thresholds,
    codexEnabled: true,
    codexRefreshSecs: 120,
    historyRangeMinutes: 1,
    overlayStyle: 'capsule',
    networkSelection: { mode: 'auto' },
  };
  let config = { ...defaults, codexRefreshSecs: seconds, codexEnabled: enabled };
  let error = null;
  const calls = [];
  const messages = [];
  const context = vm.createContext({
    document: {
      querySelector: (selector) => elements[selector] ?? null,
      querySelectorAll: () => [],
    },
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === 'get_app_config') return config;
      if (error) throw error;
      if (command === 'apply_settings_reset') config = { ...defaults };
      else if (command === 'apply_settings') {
        config = { ...args.settings, alert: args.settings.thresholds };
      } else throw new Error(`Unexpected command: ${command}`);
      return config;
    },
    historyRangeMinutes: 1,
    processTopEnabled: false,
    DEFAULT_LHM_BASE_URL: 'http://127.0.0.1:8085',
    normalizeHistoryRangeMinutes: (value) => value,
    normalizeOverlayStyle: (value) => value ?? 'capsule',
    updateChartHint() {},
    setProcessTopVisible() {},
    loadNetworkInterfaces: async () => {},
    refreshTempSourceStatus: async () => {},
    showSettingsMessage: (...args) => messages.push(args),
    readSettingsForm: () => thresholds,
    readNetworkSelection: () => ({ mode: 'auto' }),
    readNotificationEnabled: () => false,
    readHistoryRangeMinutes: () => 1,
    readPreciseTempEnabled: () => false,
    readLhmBaseUrl: () => 'http://127.0.0.1:8085',
    readOverlayEnabled: () => false,
    readAutostartEnabled: () => false,
    readOverlayAutoHide: () => false,
    readOverlayClickThrough: () => false,
    readOverlayStyle: () => 'capsule',
    readProcessTopEnabled: () => false,
    readAlertSustainSecs: () => 5,
    readQuietHoursEnabled: () => false,
    readQuietStartMinute: () => 1380,
    readQuietEndMinute: () => 420,
    readHotkey: () => '',
    readOverlayMetrics: () => ['cpu'],
    console: { error() {} },
  });
  vm.runInContext(code, context);
  context.bindSettingsUi();
  return {
    context,
    codex,
    refresh,
    calls,
    messages,
    save,
    reset,
    get config() {
      return config;
    },
    fail(message) {
      error = message;
    },
    submit: () => form.dispatch('submit'),
  };
}

test('Codex refresh selector offers the supported intervals and describes high frequency', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const select = /<select id="setting-codex-refresh"[^>]*>([\s\S]*?)<\/select>/.exec(html);
  assert.ok(select);
  assert.deepEqual(
    [...select[1].matchAll(/value="(\d+)"/g)].map((match) => Number(match[1])),
    [120, 5, 1],
  );
  assert.match(select[0], /aria-describedby="codex-refresh-hint"/);
  assert.match(html.replace(/\s+/g, ' '), /1 秒适合短时调试/);
});

for (const seconds of [120, 5, 1]) {
  test(`Codex settings load and save ${seconds}s as a numeric interval`, async () => {
    const f = fixture(seconds);
    await f.context.loadSettingsForm();
    assert.equal(f.refresh.value, String(seconds));
    assert.equal(f.codex.checked, true);
    assert.equal(f.refresh.disabled, false);
    f.refresh.value = String(seconds);
    await f.submit();
    const saved = f.calls.find((call) => call.command === 'apply_settings');
    assert.equal(saved.args.settings.codexRefreshSecs, seconds);
    assert.equal(f.config.codexRefreshSecs, seconds);
    assert.equal(f.refresh.value, String(seconds));
    assert.equal(f.save.disabled, false);
    assert.equal(f.reset.disabled, false);
  });
}

test('Codex interval edits stay local until saved and reload with the applied value', async () => {
  const f = fixture();
  await f.context.loadSettingsForm();
  for (const seconds of [5, 1, 120]) {
    f.refresh.value = String(seconds);
    assert.notEqual(f.config.codexRefreshSecs, seconds);
    await f.submit();
    assert.equal(f.config.codexRefreshSecs, seconds);
    f.refresh.value = '';
    await f.context.loadSettingsForm();
    assert.equal(f.refresh.value, String(seconds));
  }
  assert.deepEqual(
    f.calls
      .filter((call) => call.command === 'apply_settings')
      .map((call) => call.args.settings.codexRefreshSecs),
    [5, 1, 120],
  );
});

test('Codex toggle disables the interval control without losing its selected value', async () => {
  const f = fixture(5, false);
  await f.context.loadSettingsForm();
  assert.equal(f.refresh.disabled, true);
  assert.equal(f.refresh.value, '5');
  await f.submit();
  assert.equal(f.config.codexEnabled, false);
  assert.equal(f.config.codexRefreshSecs, 5);
  f.codex.checked = true;
  f.codex.dispatch('change');
  assert.equal(f.refresh.disabled, false);
  assert.equal(f.refresh.value, '5');
});

test('resetting settings restores the 120s default and re-enables Codex interval selection', async () => {
  const f = fixture(1, false);
  await f.context.loadSettingsForm();
  await f.reset.dispatch('click');
  assert.equal(f.refresh.value, '120');
  assert.equal(f.refresh.disabled, false);
  assert.equal(f.codex.checked, true);
  assert.equal(f.config.codexRefreshSecs, 120);
});

test('failed settings save preserves the edited interval for retry', async () => {
  const f = fixture(120);
  await f.context.loadSettingsForm();
  f.refresh.value = '1';
  f.fail('保存失败');
  await f.submit();
  assert.equal(f.config.codexRefreshSecs, 120);
  assert.equal(f.refresh.value, '1');
  assert.deepEqual(f.messages, [['保存失败', 'error']]);
  assert.equal(f.save.disabled, false);
  assert.equal(f.reset.disabled, false);
});
