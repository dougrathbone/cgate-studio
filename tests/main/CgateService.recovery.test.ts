import { CgateService } from '../../src/main/CgateService';
import { startMockCgate, type MockCgateHandle } from '../helpers/mockCgate';

type SessionRestore = {
  projectName: string | null;
  network: string | null;
  tree: Array<{ address: string }>;
  levels: Record<string, number>;
};

const FAST = { reconnectInitialMs: 30, reconnectMaxMs: 60, reconnectJitter: false };

function createService(): CgateService {
  return new (CgateService as unknown as new (opts?: typeof FAST) => CgateService)(FAST);
}

async function waitFor(
  pred: () => boolean,
  label: string,
  timeoutMs = 4000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe('CgateService session recovery', () => {
  let mock: MockCgateHandle;
  let svc: CgateService;

  beforeEach(async () => {
    mock = await startMockCgate();
  });

  afterEach(async () => {
    await svc?.disconnect();
    await mock.close().catch(() => {});
  });

  async function connectAndBrowse(target: MockCgateHandle = mock): Promise<void> {
    svc = createService();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: target.port,
      eventPort: target.port,
    });
    await svc.useProject('TESTPROJ');
    await svc.getTree('254');
    await svc.getNetworkLevels('254', ['56']);
  }

  it('recovers to connected after the event connection drops', async () => {
    await connectAndBrowse();
    const statuses: string[] = [];
    svc.on('status', (s) => statuses.push(s));

    mock.dropClients();

    await waitFor(() => statuses.includes('reconnecting') || svc.getStatus() === 'reconnecting', 'reconnecting');
    await waitFor(() => svc.getStatus() === 'connected', 'connected after event drop');
    expect(svc.getStatus()).toBe('connected');
    const tree = await svc.getTree('254');
    expect(tree[0]?.address).toBe('254');
  });

  it('recovers after the command connection drops', async () => {
    const command = await startMockCgate();
    const event = await startMockCgate();
    svc = createService();
    try {
      await svc.connect({
        host: '127.0.0.1',
        commandPort: command.port,
        eventPort: event.port,
      });
      await svc.useProject('TESTPROJ');
      await svc.getTree('254');

      command.dropClients();

      await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting after command drop');
      await waitFor(() => svc.getStatus() === 'connected', 'connected after command drop');
      const tree = await svc.getTree('254');
      expect(tree[0]?.applications[0]?.groups[0]?.label).toBe('Kitchen');
    } finally {
      await svc.disconnect();
      await command.close();
      await event.close();
    }
  });

  it('restores the selected project, reloads TREEXML and levels, then emits sessionRestored', async () => {
    await connectAndBrowse();
    mock.commands.length = 0;
    const restored: SessionRestore[] = [];
    svc.on('sessionRestored', (payload: SessionRestore) => restored.push(payload));

    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting before restore');
    await waitFor(() => svc.getStatus() === 'connected' && restored.length > 0, 'session restored');

    expect(mock.commands.some((c) => /^PROJECT USE TESTPROJ$/i.test(c))).toBe(true);
    expect(mock.commands.some((c) => /^TREEXML /i.test(c))).toBe(true);
    expect(mock.commands.some((c) => /GET .+\/\*\s+level/i.test(c))).toBe(true);
    expect(restored[0]).toMatchObject({
      projectName: 'TESTPROJ',
      network: '254',
    });
    expect(restored[0].tree[0]?.address).toBe('254');
    expect(restored[0].levels['254/56/4']).toBe(200);
    expect(svc.getStatus()).toBe('connected');
  });

  it('retries with backoff while C-Gate is down, then recovers when it returns', async () => {
    await connectAndBrowse();
    await mock.pause();

    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting while down');
    await new Promise((r) => setTimeout(r, 80));
    expect(svc.getStatus()).toBe('reconnecting');

    await mock.resume();
    await waitFor(() => svc.getStatus() === 'connected', 'connected after C-Gate returns');
    const tree = await svc.getTree('254');
    expect(tree[0]?.address).toBe('254');
  });

  it('does not auto-reconnect after an intentional disconnect', async () => {
    await connectAndBrowse();
    await svc.disconnect();
    mock.dropClients();
    await new Promise((r) => setTimeout(r, 120));
    expect(svc.getStatus()).toBe('disconnected');
  });

  it('recovers the TCP session even when no project or network was selected', async () => {
    svc = new CgateService();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: mock.port,
      eventPort: mock.port,
    });
    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting with defaults');
    await waitFor(() => svc.getStatus() === 'connected', 'connected with default backoff', 6000);
    expect(svc.getStatus()).toBe('connected');
  }, 10000);

  it('cancels recovery when the user disconnects during backoff', async () => {
    await connectAndBrowse();
    await mock.pause();
    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting before cancel');
    await svc.disconnect();
    await mock.resume();
    await new Promise((r) => setTimeout(r, 120));
    expect(svc.getStatus()).toBe('disconnected');
  });

  it('reloads the project after recovery when a network was not selected', async () => {
    svc = createService();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: mock.port,
      eventPort: mock.port,
    });
    await svc.useProject('TESTPROJ');
    mock.commands.length = 0;
    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting without network');
    await waitFor(() => svc.getStatus() === 'connected', 'connected without network');
    expect(mock.commands.some((c) => /^PROJECT USE TESTPROJ$/i.test(c))).toBe(true);
    expect(await svc.getProjectName()).toBe('TESTPROJ');
  });

  it('reloads and starts the project when PROJECT USE fails after reconnect', async () => {
    await connectAndBrowse();
    mock.commands.length = 0;
    mock.failNextProjectUse();
    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting before project restore');
    await waitFor(() => svc.getStatus() === 'connected', 'connected after project restore');
    expect(mock.commands).toEqual(
      expect.arrayContaining([
        'PROJECT USE TESTPROJ',
        'PROJECT LOAD TESTPROJ',
        'PROJECT START TESTPROJ',
      ]),
    );
  });

  it('recovers a discovered project after getTree without an explicit USE', async () => {
    svc = createService();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: mock.port,
      eventPort: mock.port,
    });
    await svc.getTree('254');
    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting after discovered project');
    await waitFor(() => svc.getStatus() === 'connected', 'connected after discovered project');
    const tree = await svc.getTree('254');
    expect(tree[0]?.address).toBe('254');
  });

  it('lets a fresh connect() replace an in-progress recovery', async () => {
    await connectAndBrowse();
    await mock.pause();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting before reconnect');
    await mock.resume();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: mock.port,
      eventPort: mock.port,
      project: 'TESTPROJ',
    });
    expect(svc.getStatus()).toBe('connected');
    const tree = await svc.getTree('254');
    expect(tree[0]?.address).toBe('254');
  });

  it('keeps LOGIN credentials across recovery', async () => {
    svc = createService();
    await svc.connect({
      host: '127.0.0.1',
      commandPort: mock.port,
      eventPort: mock.port,
      username: 'admin',
      password: 'secret',
    });
    await svc.useProject('TESTPROJ');
    await svc.getTree('254');

    mock.dropClients();
    await waitFor(() => svc.getStatus() === 'reconnecting', 'reconnecting after credentialed drop');
    await waitFor(() => svc.getStatus() === 'connected', 'connected after credentialed drop');
    expect(await svc.getProjectName()).toBe('TESTPROJ');
  });
});
