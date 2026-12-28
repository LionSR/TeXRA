// `/plugins`: the one row list the settings view's Plugins page renders
// (`@texra/controllers/settingsView/pluginRows`). Enter switches a TeXRA plugin or
// an installed plugin on or off; switching an untrusted plugin on asks with the
// card a run's trust request shows. MCP servers are listed read-only.

import {
  joinFacts,
  type PluginTrustRequest,
} from '@texra-ai/worldline/schemas';
import { useState } from 'react';
import { Effect } from 'effect';

import { ToolCatalog } from '@texra-ai/worldline/plugins';
import { InstalledPlugins, ToolAvailability } from '@texra-ai/worldline/host';
import { ToneLine } from '@cli/tui/ui/ToneLine';
import { buildPluginRows } from '@texra/controllers/settingsView/pluginRows';
import type { PluginRow } from '@texra/shared/settingsView/settingsViewMessages';
import {
  PLUGINS_PAGE,
  pluginRowKey,
  pluginRowName,
  pluginRowProblem,
  pluginRowState,
  pluginRowSummary,
  pluginRowToggle,
  pluginRowTrust,
} from '@ui/copy/plugins';
import { PLUGINS_TUI } from '../commands/pluginsCopy';
import { appendLocalNotice } from '../state/transcript';

import { PluginTrustRequest as TrustCard } from '../modals/PluginTrustRequest';
import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

interface PluginsListFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  /** Told why a toggle could not be saved. */
  readonly onError: (error: unknown) => void;
}

/** A trust question waiting on the user: what the plugin declares, and the
 *  continuation `enablePlugin` is suspended on. */
interface PendingTrust {
  readonly review: PluginTrustRequest;
  readonly answer: (trusted: boolean) => void;
}

function rowDescription(row: PluginRow): string {
  return joinFacts([
    pluginRowState(row),
    pluginRowSummary(row),
    pluginRowTrust(row),
    pluginRowProblem(row),
  ]);
}

export function PluginsListForm(
  props: PluginsListFormProps,
): React.JSX.Element {
  const [pending, setPending] = useState<PendingTrust | null>(null);
  const { roots } = useChatProcess();

  // Suspends the enable until the user answers the card.
  const confirmTrust = (review: PluginTrustRequest) =>
    Effect.callback<boolean>((resume) => {
      setPending({
        review,
        answer: (trusted) => {
          setPending(null);
          resume(Effect.succeed(trusted));
        },
      });
    });

  const toggle = (row: PluginRow, action: 'enable' | 'disable') => {
    // A plugin's bundled agents follow its switch (`pluginCatalogLayer`).
    if (row.kind === 'texra')
      return Effect.flatMap(ToolCatalog, (catalog) =>
        catalog.setEnabled(row.item.id, action === 'enable'),
      );
    if (row.kind === 'installed')
      return action === 'disable'
        ? InstalledPlugins.disable(row.plugin.name)
        : InstalledPlugins.enable(row.plugin.name, confirmTrust).pipe(
            Effect.map((outcome) => {
              if (outcome === 'declined')
                appendLocalNotice(PLUGINS_PAGE.declined(row.plugin.name));
            }),
          );
    return Effect.void;
  };

  return (
    <AsyncListForm<Effect.Success<ReturnType<typeof buildPluginRows>>, string>
      title="/plugins"
      compactTitle={PLUGINS_TUI.compactTitle}
      loadingLabel={PLUGINS_PAGE.loading}
      load={() =>
        Effect.flatMap(
          Effect.flatMap(ToolAvailability, (availability) =>
            availability.refresh(roots.workspace),
          ),
          (results) => buildPluginRows(roots, results),
        )
      }
      list={(data) => ({
        items: data.rows.map((row) => ({
          value: pluginRowKey(row),
          label: pluginRowName(row),
          description: rowDescription(row),
          disabled: pluginRowToggle(row) === null,
        })),
        detail:
          data.mcpWarnings.length === 0 ? undefined : (
            <ToneLine tone="warning" text={data.mcpWarnings.join(' ')} />
          ),
      })}
      question={
        pending && (
          <TrustCard
            availableRows={props.availableRows}
            payload={pending.review}
            grant={null}
            noNote
            onDecide={({ action }) => pending.answer(action === 'approve')}
          />
        )
      }
      emptyMessage={PLUGINS_PAGE.empty}
      availableRows={props.availableRows}
      description={PLUGINS_TUI.description}
      action={PLUGINS_TUI.switchAction}
      onSelect={(value, { data, update }) => {
        const row = data.rows.find(
          (candidate) => pluginRowKey(candidate) === value,
        );
        const action = row && pluginRowToggle(row);
        if (action) update(toggle(row, action), props.onError);
      }}
      onCancel={props.onClose}
    />
  );
}
