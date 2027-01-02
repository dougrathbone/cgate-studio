/**
 * @jest-environment jsdom
 */
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { App } from '../../src/renderer/App';
import type { SessionRestore, Site, Tree } from '../../src/shared/types';

const sampleTree: Tree = [
  {
    kind: 'network',
    address: '254',
    label: null,
    applications: [
      {
        kind: 'application',
        address: '56',
        label: null,
        groups: [
          {
            kind: 'group',
            address: '254/56/4',
            network: '254',
            application: '56',
            group: '4',
            label: 'Kitchen',
          },
        ],
      },
    ],
    units: [],
  },
];

const restoredTree: Tree = [
  {
    ...sampleTree[0],
    applications: [
      {
        ...sampleTree[0].applications[0],
        groups: [
          {
            ...sampleTree[0].applications[0].groups[0],
            label: 'Lounge',
          },
        ],
      },
    ],
  },
];

const homeSite: Site = { id: 'a', name: 'Home', host: '10.0.0.1', commandPort: 20023, eventPort: 20025 };

function installApi() {
  let statusCb: (s: string) => void = () => {};
  let restoredCb: ((payload: SessionRestore) => void) | null = null;
  const api = {
    connect: jest.fn().mockImplementation(async () => { statusCb('connected'); }),
    disconnect: jest.fn().mockResolvedValue(undefined),
    getTree: jest.fn().mockResolvedValue(sampleTree),
    getServerStatus: jest.fn().mockResolvedValue(null),
    onStatus: (cb: (s: string) => void) => { statusCb = cb; return () => {}; },
    onSessionRestored: (cb: (payload: SessionRestore) => void) => {
      restoredCb = cb;
      return () => {};
    },
    onState: () => () => {},
    onTrigger: () => () => {},
    onMeasurement: () => () => {},
    onTreeChanged: () => () => {},
    onActivity: () => () => {},
    sites: {
      list: jest.fn().mockResolvedValue([homeSite]),
      getImportedLabels: jest.fn().mockResolvedValue(null),
      saveImportedLabels: jest.fn(),
      add: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
    },
    project: {
      name: jest.fn().mockResolvedValue('TESTPROJ'),
      dir: jest.fn().mockResolvedValue([{ name: 'TESTPROJ', state: null }]),
      list: jest.fn().mockResolvedValue([{ name: 'TESTPROJ', state: 'started' }]),
      load: jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] }),
      start: jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] }),
      use: jest.fn().mockResolvedValue({ code: 200, text: 'OK.', lines: [] }),
      save: jest.fn(),
      import: jest.fn(),
      export: jest.fn(),
    },
    net: {
      list: jest.fn().mockResolvedValue([{ address: '254', state: 'ok' }]),
      open: jest.fn(),
      close: jest.fn(),
      sync: jest.fn(),
      health: jest.fn().mockResolvedValue({
        address: '254', state: 'ok', interfaceState: 'running', syncState: 'idle',
      }),
    },
    activity: { list: jest.fn().mockResolvedValue([]) },
    nodes: {
      getGroupDetail: jest.fn().mockResolvedValue({ label: null, level: null }),
      getNetworkLevels: jest.fn().mockResolvedValue({}),
    },
    control: {},
    labels: {},
  };
  (window as any).cgate = api;
  return {
    fireStatus: (s: string) => statusCb(s),
    fireRestored: (payload: SessionRestore) => restoredCb?.(payload),
  };
}

describe('App session recovery', () => {
  it('applies the restored tree and levels after a C-Gate drop', async () => {
    const { fireStatus, fireRestored } = installApi();
    render(<App />);
    await screen.findByText('Home');
    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(await screen.findByText(/Kitchen/)).toBeInTheDocument();

    act(() => fireStatus('reconnecting'));
    expect(screen.getByRole('button', { name: /C-Gate status: reconnecting/i })).toBeInTheDocument();

    act(() => {
      fireRestored({
        projectName: 'TESTPROJ',
        network: '254',
        tree: restoredTree,
        levels: { '254/56/4': 128 },
      });
      fireStatus('connected');
    });

    await waitFor(() => expect(screen.getByText(/Lounge/)).toBeInTheDocument());
    expect(screen.getByText('ON 50%')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /C-Gate status: connected/i })).toBeInTheDocument();
  });

  it('keeps the current tree when recovery reports no network', async () => {
    const { fireRestored } = installApi();
    render(<App />);
    await screen.findByText('Home');
    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(await screen.findByText(/Kitchen/)).toBeInTheDocument();

    act(() => {
      fireRestored({
        projectName: null,
        network: null,
        tree: [],
        levels: {},
      });
    });

    expect(screen.getByText(/Kitchen/)).toBeInTheDocument();
  });

  it('still applies the restored tree when network health refresh fails', async () => {
    const { fireRestored } = installApi();
    ((window as any).cgate.net.health as jest.Mock).mockRejectedValue(new Error('health down'));
    render(<App />);
    await screen.findByText('Home');
    await act(async () => {
      fireEvent.click(screen.getByText('Connect'));
    });
    expect(await screen.findByText(/Kitchen/)).toBeInTheDocument();

    act(() => {
      fireRestored({
        projectName: 'TESTPROJ',
        network: '254',
        tree: restoredTree,
        levels: { '254/56/4': 0 },
      });
    });

    await waitFor(() => expect(screen.getByText(/Lounge/)).toBeInTheDocument());
  });
});
