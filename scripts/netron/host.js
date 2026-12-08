import { Host } from './browser.js';
import { View } from './view.js';
import * as message from './message.js';
import workerSource from './layout.txt';

// One opaque-origin frame, one transferred MessagePort, one bounded graph.
// Keep the upstream browser's URL, storage, telemetry and file-opening paths out.
let channel;
const fail = () => channel?.postMessage('failed');
// The parent alone resolves a node ID to an authorized section. Leaf nodes
// still use Netron's native properties inspector.
class EmbeddedView extends View {
  showNodeProperties(node, source) {
    if (node?.name) channel.postMessage({ selectedNode: node.name });
    return super.showNodeProperties(node, source);
  }
}
function installInspector(placement, graph) {
  const panel = document.getElementById('sidebar');
  const button = document.createElement('button');
  button.id = 'dock-inspector';
  panel.append(button);
  const place = (side) => {
    const bottom = side === 'bottom';
    document.documentElement.classList.toggle('bottom-inspector', bottom);
    button.title = bottom ? 'Dock inspector on the right' : 'Dock inspector at the bottom';
    button.setAttribute('aria-label', button.title);
    button.onclick = () => {
      const placement = bottom ? 'right' : 'bottom';
      place(placement);
      channel.postMessage({ placement });
    };
  };
  place(placement);
  // Netron signals opening and closing by changing the panel's inline opacity.
  const sync = () => panel.classList.toggle('open-inspector', panel.style.opacity === '1');
  new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ['style'] });
  sync();
  const base = graph.metadata?.find(item => item.name === 'Base model');
  if (base) {
    const label = document.createElement('button');
    label.id = 'base-model';
    label.textContent = 'Base model · ' + base.value;
    label.title = 'Show model properties';
    label.onclick = () => document.getElementById('sidebar-model-button').click();
    document.body.append(label);
  }
}

class EmbeddedHost extends Host {
  constructor() {
    super();
    this._environment.menu = false;
    this._environment.packaged = false;
  }
  async view(view) { this._view = view; }
  async start() {
    const file = new File([this.graph], 'architecture.netron', {type:'application/json'});
    await this._open(file, [file]);
    if (!document.querySelector('svg .node')) throw new Error('Empty graph');
    channel.postMessage('rendered');
  }
  async require(id) {
    if (id === './message') return message;
    throw new Error('Unsupported reader');
  }
  worker() {
    const url = URL.createObjectURL(new Blob([workerSource], {type:'text/javascript'}));
    try { return new Worker(url); } finally { URL.revokeObjectURL(url); }
  }
  async asset() { throw new Error('External assets disabled'); }
  async request() { throw new Error('External files disabled'); }
  async message(text) { if (text) fail(); }
  get() { return undefined; }
  set() {}
  delete() {}
  event() {}
  exception() { fail(); }
  openURL() {}
  async export() {}
}
window.addEventListener('error', fail);
window.addEventListener('unhandledrejection', fail);
document.addEventListener('click', e => { if (e.target.closest?.('a')) e.preventDefault(); }, true);
window.addEventListener('message', event => {
  if (channel || event.source !== parent || event.origin !== new URL(document.baseURI).origin ||
      event.data !== 'openpond-architecture' || event.ports.length !== 1) return;
  channel = event.ports[0];
  channel.onmessage = async ({data: payload}) => {
    const data = typeof payload === "string" ? payload : payload?.graph;
    channel.onmessage = null;
    if (typeof data !== 'string' || data.length > 524288) return fail();
    try {
      const host = new EmbeddedHost();
      host.graph = data;
      await new EmbeddedView(host).start();
      installInspector(payload.placement, JSON.parse(data));
    } catch { fail(); }
  };
  channel.postMessage('ready');
});
