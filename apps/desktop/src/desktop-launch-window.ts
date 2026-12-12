import { BrowserWindow } from "electron";
import { showStartupProgressPage } from "./desktop-startup-page.js";

// This window has no app bridge. Only the trusted renderer can signal readiness.
export class DesktopLaunchWindow {
  readonly splash = new BrowserWindow({
    width: 480, height: 300, center: true, frame: false, show: false,
    resizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  private timer?: NodeJS.Timeout;
  private finishing = false;

  constructor(private readonly main: BrowserWindow) {
    this.splash.on("close", () => {
      if (!this.main.isDestroyed()) this.main.close();
    });
    main.once("closed", () => this.dispose());
  }

  async start() {
    try {
      await showStartupProgressPage(this.splash, () => {});
      if (!this.splash.isDestroyed()) this.splash.show();
    } catch {
      this.present();
    }
  }

  watchRenderer() {
    // A broken preload or a stalled lazy import must not hide recovery controls.
    if (!this.finishing && !this.timer) this.timer = setTimeout(() => this.present(), 30_000);
  }

  present(animate = false) {
    if (this.finishing) return;
    this.finishing = true;
    clearTimeout(this.timer);
    const reveal = () => {
      if (!this.main.isDestroyed()) this.main.show();
      this.dispose();
    };
    if (!animate || this.splash.isDestroyed()) return reveal();
    this.timer = setTimeout(reveal, 520);
    void this.splash.webContents.executeJavaScript(
      "document.body.classList.add('ready'); matchMedia('(prefers-reduced-motion: reduce)').matches",
    ).then(reduced => { if (reduced) reveal(); }, reveal);
  }

  private dispose() {
    clearTimeout(this.timer);
    if (!this.splash.isDestroyed()) this.splash.destroy();
  }
}
