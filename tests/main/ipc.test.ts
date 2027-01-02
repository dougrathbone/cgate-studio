jest.mock('electron', () => ({
  ipcMain: { handle: jest.fn() },
  dialog: { showOpenDialog: jest.fn(), showSaveDialog: jest.fn() },
  BrowserWindow: class {},
}));

jest.mock('../../src/main/projectImport', () => ({
  importLabelsFromFile: jest.fn().mockResolvedValue({
    source: 'home.cbz',
    networks: { '254': 'Home' },
    applications: { '254/56': 'Lighting' },
    groups: { '254/56/4': 'Kitchen' },
    stats: { networkCount: 1, groupCount: 1, labelCount: 1 },
  }),
}));

jest.mock('../../src/main/projectExport', () => ({
  exportLabelsToFile: jest.fn().mockReturnValue({
    path: '/tmp/export.xml',
    stats: { networkCount: 1, groupCount: 3, labelCount: 2, unitCount: 1 },
  }),
  exportInventoryToFile: jest.fn().mockReturnValue({
    path: '/tmp/inventory.csv',
    stats: { networkCount: 1, groupCount: 0, labelCount: 0, unitCount: 2 },
  }),
}));

jest.mock('../../src/main/CgateService', () => {
  const { EventEmitter } = require('events');
  class FakeService extends EventEmitter {
    connect = jest.fn().mockResolvedValue(undefined);
    disconnect = jest.fn().mockResolvedValue(undefined);
    getTree = jest.fn().mockResolvedValue([]);
    setLevel = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    terminateRamp = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    fireScene = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    setName = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    setTagName = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    clearTagName = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    saveProject = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    getProjectName = jest.fn().mockResolvedValue('TESTPROJ');
    listProjectsOnDisk = jest.fn().mockResolvedValue([{ name: 'TESTPROJ', state: null }]);
    listLoadedProjects = jest.fn().mockResolvedValue([{ name: 'TESTPROJ', state: 'started' }]);
    loadProject = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    startProject = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    useProject = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    listNetworks = jest.fn().mockResolvedValue([
      { address: '254', state: 'ok', interfaceState: 'running', syncState: 'idle' },
    ]);
    openNetwork = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    closeNetwork = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    syncNetwork = jest.fn().mockResolvedValue({ code: 202, text: 'Done.', lines: [] });
    refreshNetworkHealth = jest.fn().mockResolvedValue({
      address: '254', state: 'ok', interfaceState: 'running', syncState: 'idle',
    });
    getActivityLog = jest.fn().mockResolvedValue([]);
    getNetworkLevels = jest.fn().mockResolvedValue({ '254/56/4': 200 });
    identifyUnit = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    getGroupDetail = jest.fn().mockResolvedValue({ label: 'Kitchen', level: 200 });
    getGroupParams = jest.fn().mockResolvedValue({
      Name: 'Kitchen',
      Level: '128',
      RampTime: '4',
      Protected: 'no',
      Type: 'light',
    });
    getUnitParams = jest.fn().mockResolvedValue({ Name: 'DIMMER', CatalogNumber: 'DIMDC8' });
    setGroupParam = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    setUnitName = jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] });
    getServerStatus = jest.fn().mockResolvedValue({
      connection: 'connected',
      host: 'h',
      commandPort: 20023,
      eventPort: 20025,
      commandConnected: true,
      eventConnected: true,
      serverVersion: 'v2.8.0',
      serverGreeting: null,
      activeProject: { name: 'TESTPROJ', state: 'started' },
      loadedProjects: [],
      projectsOnDisk: [],
    });
  }
  return { CgateService: FakeService };
});

import { ipcMain, dialog } from 'electron';
import { registerIpc, CHANNELS } from '../../src/main/ipc';
import { importLabelsFromFile } from '../../src/main/projectImport';
import { exportLabelsToFile, exportInventoryToFile } from '../../src/main/projectExport';

const handleMock = ipcMain.handle as jest.Mock;
const showOpenDialogMock = dialog.showOpenDialog as jest.Mock;
const showSaveDialogMock = dialog.showSaveDialog as jest.Mock;
const importMock = importLabelsFromFile as jest.Mock;
const exportMock = exportLabelsToFile as jest.Mock;
const inventoryExportMock = exportInventoryToFile as jest.Mock;

function fakeStore() {
  return {
    list: jest.fn().mockReturnValue([{ id: '1', name: 'A', host: 'h', commandPort: 1, eventPort: 2 }]),
    add: jest.fn().mockReturnValue([]),
    update: jest.fn().mockReturnValue([]),
    remove: jest.fn().mockReturnValue([]),
    encryptionAvailable: jest.fn().mockReturnValue(true),
  } as any;
}

function fakeLabelStore() {
  return {
    get: jest.fn().mockReturnValue(null),
    save: jest.fn(),
    remove: jest.fn(),
  } as any;
}

function lastHandler(channel: string): Function {
  const call = [...handleMock.mock.calls].reverse().find((c) => c[0] === channel);
  return call![1];
}

describe('registerIpc', () => {
  beforeEach(() => jest.clearAllMocks());

  it('registers cgate, sites, and update handlers', () => {
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const channels = handleMock.mock.calls.map((c) => c[0]);
    expect(channels).toEqual(
      expect.arrayContaining([
        CHANNELS.connect, CHANNELS.disconnect, CHANNELS.getTree,
        CHANNELS.sitesList, CHANNELS.sitesAdd, CHANNELS.sitesUpdate, CHANNELS.sitesRemove,
        CHANNELS.updateCheck, CHANNELS.updateInstall,
      ]),
    );
  });

  it('forwards status and state events to the active window', () => {
    const send = jest.fn();
    const svc = registerIpc(() => ({ webContents: { send } } as any), fakeStore(), fakeLabelStore());
    svc.emit('status', 'connected');
    svc.emit('state', { address: '254/56/4', level: 128, on: true });
    const restored = { projectName: 'TESTPROJ', network: '254', tree: [], levels: {} };
    svc.emit('sessionRestored', restored);
    expect(send).toHaveBeenCalledWith(CHANNELS.status, 'connected');
    expect(send).toHaveBeenCalledWith(
      CHANNELS.state,
      expect.objectContaining({ address: '254/56/4', level: 128, on: true }),
    );
    expect(send).toHaveBeenCalledWith(CHANNELS.sessionRestored, restored);
  });

  it('does not throw when there is no window to forward to', () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    expect(() => svc.emit('status', 'reconnecting')).not.toThrow();
    expect(() => svc.emit('state', { address: 'a', level: 0, on: false })).not.toThrow();
  });

  it('routes cgate invocations to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const opts = { host: 'h', commandPort: 1, eventPort: 2 };
    await lastHandler(CHANNELS.connect)({}, opts);
    await lastHandler(CHANNELS.getTree)({}, '254');
    await lastHandler(CHANNELS.disconnect)({});
    expect(svc.connect).toHaveBeenCalledWith(opts);
    expect(svc.getTree).toHaveBeenCalledWith('254');
    expect(svc.disconnect).toHaveBeenCalled();
  });

  it('routes sites invocations to the store', async () => {
    const store = fakeStore();
    const labels = fakeLabelStore();
    registerIpc(() => null, store, labels);
    const input = { name: 'B', host: 'h2', commandPort: 3, eventPort: 4 };
    expect(await lastHandler(CHANNELS.sitesList)({})).toHaveLength(1);
    await lastHandler(CHANNELS.sitesAdd)({}, input);
    await lastHandler(CHANNELS.sitesUpdate)({}, { id: '1', ...input });
    await lastHandler(CHANNELS.sitesRemove)({}, '1');
    expect(store.add).toHaveBeenCalledWith(input);
    expect(store.update).toHaveBeenCalledWith({ id: '1', ...input });
    expect(store.remove).toHaveBeenCalledWith('1');
  });

  it('routes control, rename, clear-label, and project invocations to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const ref = { network: '254', application: '56', group: '4' };
    await lastHandler(CHANNELS.setLevel)({}, ref, 128, 4);
    await lastHandler(CHANNELS.terminateRamp)({}, ref);
    await lastHandler(CHANNELS.fireScene)({}, ref, 4);
    await lastHandler(CHANNELS.rename)({}, ref, 'Kitchen');
    await lastHandler(CHANNELS.clearTag)({}, ref);
    await lastHandler(CHANNELS.projectSave)({});
    await lastHandler(CHANNELS.projectName)({});
    expect(svc.setLevel).toHaveBeenCalledWith(ref, 128, 4);
    expect(svc.terminateRamp).toHaveBeenCalledWith(ref);
    expect(svc.fireScene).toHaveBeenCalledWith(ref, 4);
    expect(svc.setName).toHaveBeenCalledWith(ref, 'Kitchen');
    expect(svc.clearTagName).toHaveBeenCalledWith(ref);
    expect(svc.saveProject).toHaveBeenCalled();
    expect(svc.getProjectName).toHaveBeenCalled();
  });

  it('routes nodes:detail to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const ref = { network: '254', application: '56', group: '4' };
    const detail = await lastHandler(CHANNELS.nodeDetail)({}, ref);
    expect(svc.getGroupDetail).toHaveBeenCalledWith(ref);
    expect(detail).toEqual({ label: 'Kitchen', level: 200 });
  });

  it('routes nodes:identifyUnit to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    await lastHandler(CHANNELS.identifyUnit)({}, '254', '10');
    expect(svc.identifyUnit).toHaveBeenCalledWith('254', '10');
  });

  it('routes cgate:serverStatus to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const st = await lastHandler(CHANNELS.serverStatus)({});
    expect(svc.getServerStatus).toHaveBeenCalled();
    expect(st.serverVersion).toBe('v2.8.0');
  });

  it('routes nodes group/unit parameter handlers to the service', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const ref = { network: '254', application: '56', group: '4' };
    const groupParams = await lastHandler(CHANNELS.groupParams)({}, ref);
    const unitParams = await lastHandler(CHANNELS.unitParams)({}, '254', '10');
    await lastHandler(CHANNELS.setGroupParam)({}, ref, 'RampTime', '6');
    await lastHandler(CHANNELS.setUnitName)({}, '254', '10', 'Hall');
    expect(svc.getGroupParams).toHaveBeenCalledWith(ref);
    expect(groupParams.Name).toBe('Kitchen');
    expect(svc.getUnitParams).toHaveBeenCalledWith('254', '10');
    expect(unitParams.Name).toBe('DIMMER');
    expect(svc.setGroupParam).toHaveBeenCalledWith(ref, 'RampTime', '6');
    expect(svc.setUnitName).toHaveBeenCalledWith('254', '10', 'Hall');
  });

  it('project:import parses the chosen file and returns its labels', async () => {
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ['/tmp/home.cbz'] });
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const imp = await lastHandler(CHANNELS.projectImport)({});
    expect(importMock).toHaveBeenCalledWith('/tmp/home.cbz');
    expect(imp.groups['254/56/4']).toBe('Kitchen');
  });

  it('project:import uses the BrowserWindow when one is open', async () => {
    const win = { id: 7 } as any;
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ['/tmp/home.cbz'] });
    registerIpc(() => win, fakeStore(), fakeLabelStore());
    await lastHandler(CHANNELS.projectImport)({});
    expect(showOpenDialogMock).toHaveBeenCalledWith(win, expect.any(Object));
  });

  it('project:import returns null when the picker is cancelled', async () => {
    showOpenDialogMock.mockResolvedValue({ canceled: true, filePaths: [] });
    importMock.mockClear();
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const imp = await lastHandler(CHANNELS.projectImport)({});
    expect(imp).toBeNull();
    expect(importMock).not.toHaveBeenCalled();
  });

  it('project:export writes the chosen file and returns stats', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/out.xml' });
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const input = { tree: [], projectName: 'MYPROJ' };
    const result = await lastHandler(CHANNELS.projectExport)({}, input);
    expect(showSaveDialogMock).toHaveBeenCalled();
    expect(exportMock).toHaveBeenCalledWith('/tmp/out.xml', input);
    expect(result?.stats.labelCount).toBe(2);
  });

  it('project:export uses the BrowserWindow when one is open', async () => {
    const win = { id: 8 } as any;
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/out.xml' });
    registerIpc(() => win, fakeStore(), fakeLabelStore());
    await lastHandler(CHANNELS.projectExport)({}, { tree: [], projectName: 'MYPROJ' });
    expect(showSaveDialogMock).toHaveBeenCalledWith(win, expect.any(Object));
  });

  it('project:export returns null when the picker is cancelled', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: true, filePath: undefined });
    exportMock.mockClear();
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const result = await lastHandler(CHANNELS.projectExport)({}, { tree: [], projectName: 'X' });
    expect(result).toBeNull();
    expect(exportMock).not.toHaveBeenCalled();
  });

  it('inventory:export writes the chosen CSV and returns stats', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/inventory.csv' });
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const input = { tree: [], projectName: 'MYPROJ' };
    const result = await lastHandler(CHANNELS.inventoryExport)({}, input);
    expect(showSaveDialogMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Export unit inventory' }),
    );
    expect(inventoryExportMock).toHaveBeenCalledWith('/tmp/inventory.csv', input);
    expect(result?.stats.unitCount).toBe(2);
  });

  it('inventory:export uses the BrowserWindow when one is open', async () => {
    const win = { id: 9 } as any;
    showSaveDialogMock.mockResolvedValue({ canceled: false, filePath: '/tmp/inventory.csv' });
    registerIpc(() => win, fakeStore(), fakeLabelStore());
    await lastHandler(CHANNELS.inventoryExport)({}, { tree: [], projectName: 'MYPROJ' });
    expect(showSaveDialogMock).toHaveBeenCalledWith(win, expect.any(Object));
  });

  it('inventory:export returns null when the picker is cancelled', async () => {
    showSaveDialogMock.mockResolvedValue({ canceled: true, filePath: undefined });
    inventoryExportMock.mockClear();
    registerIpc(() => null, fakeStore(), fakeLabelStore());
    const result = await lastHandler(CHANNELS.inventoryExport)({}, { tree: [], projectName: 'X' });
    expect(result).toBeNull();
    expect(inventoryExportMock).not.toHaveBeenCalled();
  });

  it('routes nodes:networkLevels with optional applications', async () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    await lastHandler(CHANNELS.networkLevels)({}, '254', ['56']);
    expect(svc.getNetworkLevels).toHaveBeenCalledWith('254', ['56']);
  });

  it('removes persisted labels when a site is deleted', async () => {
    const labels = fakeLabelStore();
    registerIpc(() => null, fakeStore(), labels);
    await lastHandler(CHANNELS.sitesRemove)({}, 'site-1');
    expect(labels.remove).toHaveBeenCalledWith('site-1');
  });

  it('loads and saves imported labels for a site', async () => {
    const labels = fakeLabelStore();
    const imp = {
      source: 'x.cbz',
      networks: { '254': 'Home' },
      applications: {},
      groups: { '254/56/4': 'Kitchen' },
      stats: { networkCount: 1, groupCount: 1, labelCount: 1 },
    };
    labels.get.mockReturnValue(imp);
    registerIpc(() => null, fakeStore(), labels);
    expect(await lastHandler(CHANNELS.sitesLabelsGet)({}, 'site-1')).toBe(imp);
    await lastHandler(CHANNELS.sitesLabelsSave)({}, 'site-1', imp);
    expect(labels.save).toHaveBeenCalledWith('site-1', imp);
  });

  it('registers update check and install handlers', async () => {
    const updates = { check: jest.fn().mockResolvedValue(undefined), quitAndInstall: jest.fn() };
    registerIpc(() => null, fakeStore(), fakeLabelStore(), updates);
    await lastHandler(CHANNELS.updateCheck)({});
    await lastHandler(CHANNELS.updateInstall)({});
    expect(updates.check).toHaveBeenCalled();
    expect(updates.quitAndInstall).toHaveBeenCalled();
  });

  it('rejects invalid project names and SET param names at the IPC boundary', () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    expect(() => lastHandler(CHANNELS.projectLoad)({}, 'bad name')).toThrow(/Invalid project/i);
    expect(() =>
      lastHandler(CHANNELS.setGroupParam)(
        {},
        { network: '254', application: '56', group: '4' },
        'Ramp Time',
        '6',
      ),
    ).toThrow(/Invalid parameter/i);
    expect(svc.loadProject).not.toHaveBeenCalled();
    expect(svc.setGroupParam).not.toHaveBeenCalled();
  });

  it('rejects malformed group refs and network addresses', () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    expect(() =>
      lastHandler(CHANNELS.setLevel)({}, { network: 'x', application: '56', group: '4' }, 128),
    ).toThrow(/Invalid network/i);
    expect(() => lastHandler(CHANNELS.netOpen)({}, 'net!')).toThrow(/Invalid network/i);
    expect(svc.setLevel).not.toHaveBeenCalled();
    expect(svc.openNetwork).not.toHaveBeenCalled();
  });

  it('reports whether site passwords can be persisted', () => {
    const store = fakeStore();
    registerIpc(() => null, store, fakeLabelStore());
    expect(lastHandler(CHANNELS.sitesCanPersistPassword)({})).toBe(true);
    expect(store.encryptionAvailable).toHaveBeenCalled();
  });

  it('forwards service error events as activity notes', () => {
    const send = jest.fn();
    const svc = registerIpc(() => ({ webContents: { send } } as any), fakeStore(), fakeLabelStore());
    svc.emit('error', new Error('socket down'));
    expect(send).toHaveBeenCalledWith(CHANNELS.status, 'error');
    expect(send).toHaveBeenCalledWith(
      CHANNELS.activity,
      expect.objectContaining({ direction: 'info', text: expect.stringContaining('socket down') }),
    );
  });

  it('rejects invalid connect options and site payloads', () => {
    const store = fakeStore();
    registerIpc(() => null, store, fakeLabelStore());
    expect(() =>
      lastHandler(CHANNELS.connect)({}, { host: 'bad host', commandPort: 20023, eventPort: 20025 }),
    ).toThrow(/Invalid host/i);
    expect(() =>
      lastHandler(CHANNELS.sitesAdd)({}, {
        name: '',
        host: '127.0.0.1',
        commandPort: 20023,
        eventPort: 20025,
      }),
    ).toThrow(/Invalid site name/i);
    expect(store.add).not.toHaveBeenCalled();
  });

  it('rejects invalid fireScene selectors and identify unit addresses', () => {
    const svc = registerIpc(() => null, fakeStore(), fakeLabelStore());
    const ref = { network: '254', application: '202', group: '1' };
    expect(() => lastHandler(CHANNELS.fireScene)({}, ref, Number.NaN)).toThrow(/Invalid level/i);
    expect(() => lastHandler(CHANNELS.identifyUnit)({}, '254', 'u')).toThrow(/Invalid unit/i);
    expect(svc.fireScene).not.toHaveBeenCalled();
    expect(svc.identifyUnit).not.toHaveBeenCalled();
  });

  it('rejects oversized label imports on save', () => {
    const labels = fakeLabelStore();
    registerIpc(() => null, fakeStore(), labels);
    const groups: Record<string, string> = {};
    for (let i = 0; i < 50_001; i++) groups[String(i)] = 'x';
    expect(() =>
      lastHandler(CHANNELS.sitesLabelsSave)({}, 'site-1', {
        source: 'x',
        networks: {},
        applications: {},
        groups,
        stats: { networkCount: 0, groupCount: 0, labelCount: 0 },
      }),
    ).toThrow(/too large/i);
    expect(labels.save).not.toHaveBeenCalled();
  });
});
