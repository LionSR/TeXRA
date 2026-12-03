// Runs inside the VS Code extension host (loaded by vscode-host-e2e-runner.mjs).
// Plain CommonJS on purpose: the host `require`s it directly, no build step.
const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const vscode = require('vscode');

const EXTENSION_ID = 'texra-ai.texra';
console.log('[texra e2e] suite loaded');
const dataRoot = path.join(os.homedir(), '.texra');

/**
 * One step of the suite, said as it starts and bounded: a step that never
 * finishes fails with its name instead of holding the job until CI cancels
 * it with no output (#13761 to #13868 hung that way).
 */
async function step(label, program, ms = 90_000) {
  console.log(`[texra e2e] ${label}`);
  return await Promise.race([
    program(),
    // Unreferenced, so a step that finished leaves nothing holding the host.
    sleep(ms, undefined, { ref: false }).then(() => {
      throw new Error(`timed out after ${ms} ms: ${label}`);
    }),
  ]);
}

async function run() {
  // The services module names the service's log and reads its lines; it is
  // an ES module, which CommonJS loads with `import()` on every supported
  // VS Code.
  const services = await import('./texra-services.mjs');
  const serviceLog = services.serviceLogPath(dataRoot);
  try {
    await checks(services, serviceLog);
  } catch (error) {
    // What the service said is the evidence a failed run needs.
    const log = existsSync(serviceLog)
      ? readFileSync(serviceLog, 'utf8').slice(-6000)
      : '(no service log)';
    console.log(`[texra e2e] failed; service log tail:\n${log}`);
    throw error;
  }
}

async function checks({ serviceAnnouncements }, serviceLog) {
  // The runner swapped the home: nothing here may reach the developer's.
  const realHome = process.env.TEXRA_E2E_REAL_HOME;
  assert.ok(realHome, 'the runner did not say which home it replaced');
  assert.notEqual(
    path.resolve(os.homedir()),
    path.resolve(realHome),
    `the extension host still resolves the real home (${realHome})`,
  );
  assert.ok(
    path.relative(path.join(realHome, '.texra'), dataRoot).startsWith('..'),
    `the service record would land in the real ~/.texra (${dataRoot})`,
  );

  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(
    extension,
    `${EXTENSION_ID} is not loaded from extensionDevelopmentPath`,
  );
  await step('activate', () => extension.activate());
  assert.equal(extension.isActive, true, 'the extension did not activate');

  // A manifest command with no registration is a silent failure otherwise.
  const registered = new Set(await vscode.commands.getCommands(true));
  const missing = extension.packageJSON.contributes.commands
    .map((c) => c.command)
    .filter((id) => !registered.has(id));
  assert.deepEqual(
    missing,
    [],
    `manifest commands with no registration: ${missing}`,
  );

  // The commands that open the extension's own surfaces run without throwing.
  for (const command of [
    'texra.showProgressView',
    'texra.showModels',
    'texra.openProgressViewInTab',
  ])
    await step(command, () => vscode.commands.executeCommand(command), 30_000);

  // The panel opens asynchronously after the command resolves.
  const isTexraWebviewTab = (tab) =>
    tab.input instanceof vscode.TabInputWebview &&
    /texra/i.test(tab.input.viewType);
  const openTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
  const deadline = Date.now() + 10_000;
  while (!openTabs().some(isTexraWebviewTab) && Date.now() < deadline) {
    await sleep(200);
  }
  assert.ok(
    openTabs().some(isTexraWebviewTab),
    `no TeXRA webview tab opened; tabs: ${openTabs().map((t) => `${t.label} (${t.input?.constructor?.name}:${t.input?.viewType})`)}`,
  );

  // The window is a client of the background service (no service runs on
  // Windows yet): activation started it from the shipped bundle, and a task
  // this window launches runs there, not in the window. The runner checks
  // that the service outlives the window.
  if (process.platform === 'win32') return;
  // The service names itself in its log once it holds the record: the
  // newest such line is the running one.
  const listening = () => serviceAnnouncements(serviceLog).at(-1);
  const until = async (label, check) => {
    const end = Date.now() + 60_000;
    while (!check()) {
      assert.ok(Date.now() < end, `timed out waiting for ${label}`);
      await sleep(250);
    }
  };
  await step('the service record', () =>
    until('the service record', () => listening() !== undefined),
  );
  const info = listening();
  assert.equal(
    info.version,
    extension.packageJSON.version,
    'the service reports the extension version it was started from',
  );
  // No provider key in this home: the task ends at once, but in the service.
  // The command finishes when the task ends; the suite waits only for the
  // service to start it.
  // The command's argument is the launch configuration itself: a run names
  // its own label, and a configuration without one is rejected before it
  // reaches the service.
  void vscode.commands
    .executeCommand('texra.execute', {
      label: 'assistant',
      model: 'openai/gpt-5.6-sol',
      instruction: 'Service E2E task',
    })
    .then(
      () => undefined,
      () => undefined,
    );
  const log = () => readFileSync(serviceLog, 'utf8');
  await step('the service to start the task', () =>
    until('the service to start the task', () =>
      /Starting run \(runId: [0-9a-f]{12}\)/.test(log()),
    ),
  );
  // The window attached its editor (diagnostics, PDFs, tool-edit previews)
  // before its project's session was opened there.
  assert.doesNotMatch(
    log(),
    /No TeXRA window of .* is attached/,
    'the window should be attached to the service as its project window',
  );
}

module.exports = { run };
