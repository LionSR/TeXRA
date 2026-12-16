# The plugin system: open items

Date: 2026-11-21
Status: proposed
Origin: a pass on 2026-11-21 over the plugin table, the native loader, the
install and trust modules, hooks and MCP servers for design red flags, read
again on 2026-11-23 and against the tree on 2026-12-16. Ten of its twelve
findings landed, were declined or lost their code. This note keeps the two
that wait on the owner; the pass's text is in git history.

## Open

1. **The copies of native code carry hand-written process tracking.**
   `processCopies` (`packages/harness/src/tools/nativePlugins.ts`) names a
   process's directory by its id and removes the directories of processes
   that no longer run. Effect's scoped temp directory under the system's
   temp folder needs none of that, but macOS and systemd remove temp files
   left unread for days, and a window open that long would lose the files
   its plugin reads later. Also open, each an owner decision:
   - every process copies every revision it loads, so a one-shot `texra run`
     pays the copy each time;
   - a revision's copy stays until the process ends;
   - the copy is not digested, so a write between the read that found the
     plugin trusted and the copy runs under the trusted revision.
2. **`GlobalStorageFs` is on the plugin authoring entry with no plugin
   importing it.** `packages/harness/src/tools/pluginSurface.ts` exports it
   beside `StorageFs` and `WorkspaceFs`; outside the harness only suites
   under `src/test-kernel/support/` import it. The entry is the published
   surface and the value a native plugin is handed, so removing the name is
   the owner's call.

## Checked and left

- **`InstalledPlugins.describeNative` as a second name for
  `describeProvides`**
  (`packages/harness/src/common/plugins/installedPlugins.ts`): it is how the
  CLI reaches it, since a host imports no harness internal.
- **`ToolCatalog` and `ToolCatalogOwner`, one object under two tags**
  (`packages/harness/src/tools/liveTools.ts`): the narrow tag is what a host
  and a plugin layer may read; the wide one adds the shutdown step and the
  session catalog.
- **`copyPlugin` on `fs.copy`**
  (`packages/harness/src/tools/nativePlugins.ts`): Node's copy takes `.git`
  and points a link inside the plugin at the original, not at the copy.
- **The digest's `LRUCache` on Effect's `Cache`**
  (`packages/harness/src/common/plugins/pluginDigest.ts`): it is a
  synchronous bounded map; Effect's is effectful.
