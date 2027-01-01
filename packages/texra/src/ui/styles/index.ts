// The style sheets nearly every webview component composes. The control skins
// reach them through `commonViewStyles`. A sheet with few consumers
// (`markdownStyles`, `statusIndicatorStyles`, `popoverPanelStyles`) or a
// narrower one (`controlStyles`) is imported from its own file.
export { commonViewStyles, visuallyHiddenStyles } from './commonViewStyles';
export { visuallyHiddenDeclarations } from './controlStyles';
export { designTokens } from './litStyles';
