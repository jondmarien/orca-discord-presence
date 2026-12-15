import { expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { buildActivity, localAssetName } from '../src/presence/activity'
import { createAgentTable } from '../src/presence/agents'
import { normalizeSettings } from '../src/presence/settings'

const SNAPSHOT = {
  displayName: 'acme-payments',
  branch: 'feat/refund-flow',
  terminalCount: 3,
  agentState: 'working',
  stateStartedAtMs: 1_700_000_000_000,
  machineName: 'jon-desktop'
}

const NOW_MS = 1_700_000_060_000

function settingsWith(overrides: Record<string, unknown>) {
  return normalizeSettings({ ...overrides })
}

test('detail level off produces no activity at all', () => {
  const activity = buildActivity(SNAPSHOT, settingsWith({ detailLevel: 'off' }), NOW_MS)
  expect(activity).toBeNull()
})

test('disabled produces no activity even at full detail', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ enabled: false, detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity).toBeNull()
})

test('generic leaks no workspace, branch, or machine name', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'generic', showBranch: true, showMachine: true }),
    NOW_MS
  )
  const serialized = JSON.stringify(activity)
  expect(activity?.details).toBe('Working in Orca')
  expect(serialized.includes('acme-payments')).toBe(false)
  expect(serialized.includes('refund-flow')).toBe(false)
  expect(serialized.includes('jon-desktop')).toBe(false)
})

test('workspace level shows the workspace name but never the branch', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'workspace', showBranch: true }),
    NOW_MS
  )
  expect(activity?.details).toBe('acme-payments')
  expect(JSON.stringify(activity).includes('refund-flow')).toBe(false)
})

test('full level with showBranch renders workspace and branch', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'full', showBranch: true }),
    NOW_MS
  )
  expect(activity?.details).toBe('acme-payments — feat/refund-flow')
})

test('full level without showBranch omits the branch', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'full', showBranch: false }),
    NOW_MS
  )
  expect(activity?.details).toBe('acme-payments')
})

test('state combines agent state, terminals, and machine when enabled', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({
      detailLevel: 'full',
      showAgentState: true,
      showTerminals: true,
      showMachine: true
    }),
    NOW_MS
  )
  expect(activity?.state).toBe('working · 3 terminals · jon-desktop')
})

test('a single terminal is not pluralized', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, terminalCount: 1 },
    settingsWith({ detailLevel: 'full', showAgentState: false, showTerminals: true }),
    NOW_MS
  )
  expect(activity?.state).toBe('1 terminal')
})

test('machineLabel overrides the detected machine name', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({
      detailLevel: 'full',
      showAgentState: false,
      showMachine: true,
      machineLabel: 'work-laptop'
    }),
    NOW_MS
  )
  expect(activity?.state).toBe('work-laptop')
})

test('agent state done renders as completed with the completed asset', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'done' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('completed')
  expect(activity?.assets.small_image).toBe('completed')
  expect(activity?.assets.small_text).toBe('completed')
})

test('no agent state renders as idle with the idle asset', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: undefined },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('idle')
  expect(activity?.assets.small_image).toBe('idle')
  expect(activity?.assets.small_text).toBe('idle')
})

test('a raw idle state renders as idle, not completed', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'idle' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('idle')
  expect(activity?.assets.small_image).toBe('idle')
})

test('an unrecognized agent state reads idle rather than leaking or claiming completion', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'exfiltrating-secrets' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('idle')
  expect(activity?.assets.small_image).toBe('idle')
  expect(activity?.assets.small_text).toBe('idle')
})

test('showElapsed emits unix seconds, not milliseconds', () => {
  const activity = buildActivity(SNAPSHOT, settingsWith({ detailLevel: 'full', elapsedMode: 'state' }), NOW_MS)
  expect(activity?.timestamps?.start).toBe(Math.floor(SNAPSHOT.stateStartedAtMs / 1000))
})

test('showElapsed disabled omits timestamps entirely', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'full', showElapsed: false }),
    NOW_MS
  )
  expect(activity && 'timestamps' in activity).toBe(false)
})

test('a future start timestamp is clamped to now', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, stateStartedAtMs: NOW_MS + 60_000 },
    settingsWith({ detailLevel: 'full', elapsedMode: 'state' }),
    NOW_MS
  )
  expect(activity?.timestamps?.start).toBe(Math.floor(NOW_MS / 1000))
})

test('over-long names are truncated to discord limits', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, displayName: 'x'.repeat(400) },
    settingsWith({ detailLevel: 'workspace' }),
    NOW_MS
  )
  expect((activity?.details.length ?? 0) <= 128).toBe(true)
})

test('running aliases to the working asset and label', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'running' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('working')
  expect(activity?.assets.small_image).toBe('working')
  expect(activity?.assets.small_text).toBe('working')
})

test('needs_input aliases to waiting for input', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'needs_input' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  expect(activity?.state).toBe('waiting for input')
  expect(activity?.assets.small_image).toBe('waiting')
})

test('an unrecognized agent state is omitted from the serialized payload', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentState: 'exfiltrating-secrets' },
    settingsWith({ detailLevel: 'full' }),
    NOW_MS
  )
  const serialized = JSON.stringify(activity)
  expect(activity?.state).toBe('idle')
  expect(serialized.includes('exfiltrating-secrets')).toBe(false)
})

test('an https openUrl with showOpenButton attaches one Discord button', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({
      detailLevel: 'generic',
      showOpenButton: true,
      openUrl: 'https://orca.example/docs',
      openButtonLabel: 'Open Orca'
    }),
    NOW_MS
  )
  expect(activity?.buttons).toEqual([{ label: 'Open Orca', url: 'https://orca.example/docs' }])
})

test('buttons are omitted without a flag or https URL', () => {
  const noFlag = buildActivity(
    SNAPSHOT,
    settingsWith({ openUrl: 'https://orca.example', showOpenButton: false }),
    NOW_MS
  )
  expect(noFlag && 'buttons' in noFlag).toBe(false)
  const noUrl = buildActivity(SNAPSHOT, settingsWith({ showOpenButton: true, openUrl: '' }), NOW_MS)
  expect(noUrl && 'buttons' in noUrl).toBe(false)
})

test('showAgentCount prefixes the state line', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentCount: 2 },
    settingsWith({ detailLevel: 'full', showAgentState: true, showAgentCount: true }),
    NOW_MS
  )
  expect(activity?.state).toBe('2 agents · working')
})

test('a single agent is not pluralized when the count is shown', () => {
  const activity = buildActivity(
    { ...SNAPSHOT, agentCount: 1, agentState: 'blocked' },
    settingsWith({
      detailLevel: 'full',
      showAgentState: true,
      showAgentCount: true,
      showTerminals: false,
      showMachine: false
    }),
    NOW_MS
  )
  expect(activity?.state).toBe('1 agent · blocked')
})

test('an empty state string is omitted rather than sent blank', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({
      detailLevel: 'full',
      showAgentState: false,
      showTerminals: false,
      showMachine: false
    }),
    NOW_MS
  )
  expect(activity && 'state' in activity).toBe(false)
})

test('every Discord asset key carries the -v2 suffix and maps back to a local file', () => {
  const activity = buildActivity({ ...SNAPSHOT, agentState: 'blocked' }, normalizeSettings({}), NOW_MS)
  expect(activity?.assets.large_image).toBe('orca-v2')
  expect(activity?.assets.small_image).toBe('blocked')
  expect(localAssetName('blocked')).toBe('state-blocked')
  expect(existsSync(join(import.meta.dir, '..', 'assets', `${localAssetName(activity!.assets.small_image)}.png`))).toBe(true)
})

test('a chat title in the agent table never reaches the Discord or bridge payload', () => {
  const table = createAgentTable({ now: () => 1_000_000 })
  const title = 'Secret chat: rotate prod keys'
  table.upsert({ workspaceId: 'w', paneKey: 'p', terminalId: 't1', state: 'working', receivedAt: 1_000_000, kind: 'claude', title })
  const summary = table.summarize()
  const activity = buildActivity(
    { ...SNAPSHOT, ...summary },
    settingsWith({ detailLevel: 'full', showAgentCount: true, showTerminals: true, showMachine: true }),
    NOW_MS
  )
  // The bridge POSTs exactly this activity as JSON.
  expect(JSON.stringify(activity)).not.toContain(title)
  expect(JSON.stringify(summary)).not.toContain(title)
})

test('session mode uses sessionStartMs', () => {
  const snapshot = { ...SNAPSHOT, stateStartedAtMs: 1_700_000_050_000, sessionStartMs: 1_699_990_000_000 }
  const activity = buildActivity(snapshot, settingsWith({ elapsedMode: 'session' }), NOW_MS)
  expect(activity?.timestamps?.start).toBe(Math.floor(1_699_990_000_000 / 1000))
})

test('state mode uses stateStartedAtMs', () => {
  const snapshot = { ...SNAPSHOT, stateStartedAtMs: 1_700_000_050_000, sessionStartMs: 1_699_990_000_000 }
  const activity = buildActivity(snapshot, settingsWith({ elapsedMode: 'state' }), NOW_MS)
  expect(activity?.timestamps?.start).toBe(Math.floor(1_700_000_050_000 / 1000))
})

test('session mode without a session omits timestamps', () => {
  const activity = buildActivity(SNAPSHOT, settingsWith({ elapsedMode: 'session' }), NOW_MS)
  expect(activity?.timestamps).toBeUndefined()
})

test('showProject prefixes workspace at workspace/full and never leaks at generic', () => {
  const withProject = { ...SNAPSHOT, projectName: 'acme-core', displayName: 'feat-auth' }
  expect(
    buildActivity(withProject, settingsWith({ detailLevel: 'generic', showProject: true }), NOW_MS)?.details
  ).toBe('Working in Orca')
  expect(
    buildActivity(withProject, settingsWith({ detailLevel: 'workspace', showProject: false }), NOW_MS)?.details
  ).toBe('feat-auth')
  expect(
    buildActivity(withProject, settingsWith({ detailLevel: 'workspace', showProject: true }), NOW_MS)?.details
  ).toBe('acme-core / feat-auth')
  expect(
    buildActivity(withProject, settingsWith({ detailLevel: 'full', showProject: true, showBranch: true }), NOW_MS)
      ?.details
  ).toBe('acme-core / feat-auth — feat/refund-flow')
  // Identical project and workspace name does not repeat.
  expect(
    buildActivity(
      { ...SNAPSHOT, projectName: 'acme-payments', displayName: 'acme-payments' },
      settingsWith({ detailLevel: 'workspace', showProject: true }),
      NOW_MS
    )?.details
  ).toBe('acme-payments')
})

test('showSessionStats formats tokens and messages compactly and omits zeros', () => {
  const statsSnap = { ...SNAPSHOT, sessionTokens: 142_300, sessionMessages: 38 }
  expect(
    buildActivity(statsSnap, settingsWith({ showSessionStats: 'off' }), NOW_MS)?.state
  ).toBe('working')
  expect(
    buildActivity(statsSnap, settingsWith({ showSessionStats: 'tokens' }), NOW_MS)?.state
  ).toBe('working · 142k tokens')
  expect(
    buildActivity(statsSnap, settingsWith({ showSessionStats: 'messages' }), NOW_MS)?.state
  ).toBe('working · 38 msgs')
  expect(
    buildActivity(statsSnap, settingsWith({ showSessionStats: 'both' }), NOW_MS)?.state
  ).toBe('working · 142k tokens · 38 msgs')
  expect(
    buildActivity({ ...SNAPSHOT, sessionTokens: 0, sessionMessages: 1 }, settingsWith({ showSessionStats: 'both' }), NOW_MS)?.state
  ).toBe('working · 1 msg')
})

test('taskTitle and outcome never leak into Discord activity or agent summary', () => {
  const table = createAgentTable({ now: () => 1_000_000 })
  table.upsert({
    workspaceId: 'w',
    paneKey: 'p',
    terminalId: 't1',
    state: 'done',
    receivedAt: 1_000_000,
    kind: 'claude',
    taskTitle: 'Confidential task: prod migration',
    outcome: 'failure'
  })
  const summary = table.summarize()
  const activity = buildActivity(
    { ...SNAPSHOT, ...summary },
    settingsWith({ detailLevel: 'full', showAgentCount: true }),
    NOW_MS
  )
  expect(JSON.stringify(activity)).not.toContain('Confidential task')
  expect(JSON.stringify(activity)).not.toContain('failure')
  expect(JSON.stringify(summary)).not.toContain('Confidential task')
})

test('a workspace name under two characters falls back instead of breaking Discord', () => {
  // Discord rejects details/state shorter than 2 chars; `~` is Orca's home workspace name.
  const activity = buildActivity(
    { ...SNAPSHOT, displayName: '~', branch: undefined },
    settingsWith({ detailLevel: 'full', showBranch: true }),
    NOW_MS
  )
  expect(activity?.details).toBe('Working in Orca')
})

test('a state under two characters is omitted', () => {
  const activity = buildActivity(
    SNAPSHOT,
    settingsWith({ detailLevel: 'full', showAgentState: false, showMachine: true, machineLabel: 'x' }),
    NOW_MS
  )
  expect(activity?.state).toBeUndefined()
})
