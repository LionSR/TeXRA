// Web Awesome runtime (theme + token bridge); components are added per family.
import '@ui/wa';

// Local imports - settings view app
import './SettingsApp';
import { hostBridge } from '@texra/shared/hostBridge';

const app = document.querySelector('settings-app');
if (!app)
  throw new Error('The settings webview HTML carries no <settings-app>');
window.addEventListener('message', (event) => app.receive(event.data));
app.connect((message) => hostBridge.postMessage(message));
