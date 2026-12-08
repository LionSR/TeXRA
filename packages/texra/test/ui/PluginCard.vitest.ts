import { expect, it, vi } from 'vitest';
import {
  HOST_BRIDGE_API_KEY,
  type HostBridgeApi,
} from '@texra/shared/hostBridgeTypes';
import type { PluginCard } from '@ui/settings/components/plugins/PluginCard';
import {
  mountComponent,
  useLitComponentTestDom,
} from '@test/progressView/litComponentTestUtils';

const postMessage = vi.fn();
useLitComponentTestDom(async () => {
  vi.stubGlobal(HOST_BRIDGE_API_KEY, {
    postMessage,
    getState: vi.fn(),
    setState: vi.fn(),
  } satisfies HostBridgeApi);
  await import('@ui/settings/components/plugins/PluginCard');
});

it('offers a trust review only for a changed plugin the host can read and enable', async () => {
  const installed = {
    name: 'paper',
    source: './paper',
    enabled: true,
    trusted: false,
    skillCount: 0,
    commandCount: 0,
    agentCount: 0,
    mcpServers: [],
    programs: [],
  };
  const reviewButton = async (code: string[], problem?: string) => {
    const card = await mountComponent<PluginCard>('plugin-card', {
      row: {
        kind: 'installed',
        plugin:
          problem === undefined
            ? { ...installed, code }
            : { name: 'paper', source: './paper', enabled: true, problem },
      },
    });
    return card.shadowRoot?.querySelector<HTMLElement>(
      'wa-button[aria-label="Review"]',
    );
  };

  const review = await reviewButton([]);
  review?.click();
  expect(postMessage).toHaveBeenCalledWith({
    command: 'pluginAction',
    action: 'enable',
    name: 'paper',
  });
  expect.soft(await reviewButton([], 'Unreadable manifest')).toBeNull();
  expect.soft(await reviewButton(['LSP servers'])).toBeNull();
});
