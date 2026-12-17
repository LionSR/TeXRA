/**
 * The plugin authoring surface for `@texra-ai/worldline`: what a tool or a
 * plugin is written with. The built-in plugins are
 * [`@texra-ai/worldline/builtins`](./builtins).
 *
 * > **Guide:** Read [Plugins, Tools & Codemode](/api/plugins-and-codemode) for
 * > how to author tools and plugins, how step-pinned catalogs work, and how the
 * > `script` (Codemode) sandbox runs.
 *
 * ### Key exports by role
 *
 * - **Plugin & tool authoring**: [`defineTool`](#definetool),
 *   [`definePlugin`](#defineplugin) and the
 *   [`Plugin`](#plugin) it returns (what a plugin package declares it exports),
 *   [`executed`](#executed), [`errorResult`](#errorresult),
 *   [`ToolError`](#toolerror), [`nullishWithDefault`](#nullishwithdefault),
 *   [`optionalInput`](#optionalinput),
 *   [`resolveToolPath`](#resolvetoolpath), and file-edit approval helpers
 *   ([`requestToolEditApproval`](#requesttooleditapproval),
 *   [`approvedWriteConflict`](#approvedwriteconflict)).
 * - **Native plugins**: an installed plugin folder's `harness.mjs` is a
 *   module whose default export ([`NativeEntryModule`](#nativeentrymodule))
 *   receives this surface and the host's `effect` modules
 *   ([`NativePluginHost`](#nativepluginhost)) and returns a [`Plugin`](#plugin).
 *   The process loads enabled, trusted modules once, when a launch or step
 *   first reads the plugin table. Cancelling that read leaves the load
 *   running. Restart the process to apply later changes, even when you
 *   disable a module.
 * - **Runtime callbacks inside a tool**: the run id, lifetime, approval policy and user questions on
 *   [`ToolContext`](#toolcontext) and child process launches through
 *   [`launchProcessChild`](#launchprocesschild).
 * - **Settings, stores & signals**: [`Settings`](#settings) over a
 *   [`ConfigProvider`](#configprovider) and a [`StateStore`](#statestore)
 *   (failing with [`StateReadFailed`](#statereadfailed),
 *   [`StateValueInvalid`](#statevalueinvalid),
 *   [`StateWriteFailed`](#statewritefailed) or
 *   [`ConfigWriteFailed`](#configwritefailed)), the rooted file systems
 *   ([`WorkspaceFs`](#workspacefs), [`StorageFs`](#storagefs),
 *   [`GlobalStorageFs`](#globalstoragefs)), and the process services a
 *   plugin layer may read ([`AppState`](#appstate),
 *   [`GlobalValues`](#globalvalues), [`ToolCatalog`](#toolcatalog),
 *   [`AppSignals`](#appsignals)).
 * - **Lifetimes, prompt sections & durable rows**:
 *   [`PromptSection`](#promptsection),
 *   [`ProcessPluginLayer`](#processpluginlayer),
 *   [`SessionPluginLayer`](#sessionpluginlayer), [`PluginHold`](#pluginhold),
 *   [`FactKind`](#factkind), and [`Program`](#program).
 */
export * from '@tools/pluginSurface';
