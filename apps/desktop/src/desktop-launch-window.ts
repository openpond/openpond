import { app, BrowserWindow } from "electron";
import { desktopLogger } from "./desktop-environment.js";
import { STARTUP_EXIT_MS, STARTUP_LIFT_MS } from "./desktop-startup-progress-page.js";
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
  private liftStarted?: number;
  private exitStarted?: number;
  private reducedMotion = false;
  private reveal?: () => void;
  private readonly timings: Record<string, number> = { windowMs: Math.round(process.uptime() * 1000) };

  constructor(private readonly main: BrowserWindow) {
    this.splash.on("close", () => {
      if (!this.main.isDestroyed()) this.main.close();
    });
    main.once("closed", () => this.dispose());
  }

  async start() {
    try {
      await showStartupProgressPage(this.splash, () => {});
      if (this.splash.isDestroyed()) return;
      this.splash.show();
      if (this.exitStarted !== undefined) this.animateExit();
    } catch {
      // A failed splash must not reveal a still-loading workspace.
      this.reducedMotion = true;
      this.reveal?.();
    }
  }

  watchRenderer() {
    // A broken preload or a stalled lazy import must not hide recovery controls.
    if (!this.finishing && !this.timer) this.timer = setTimeout(() => this.present(), 30_000);
  }

  markServerReady(spawnMs?: number) {
    if (spawnMs !== undefined) this.timings.serverSpawnMs = spawnMs;
    this.timings.serverMs ??= Math.round(process.uptime() * 1000);
    // Start only the upward motion during bootstrap. The logo stays above
    // the water until data arrives, even on a long workspace read.
    if (!app.isPackaged || this.finishing || this.exitStarted !== undefined ||
        this.splash.isDestroyed() || !this.splash.isVisible()) return;
    this.liftStarted = performance.now();
    void this.splash.webContents.executeJavaScript("document.body.classList.add('lifting')")
      .catch(() => { this.liftStarted = undefined; });
  }

  // Animate while React commits the workspace. Readiness remains a separate
  // signal so slow renders can never expose an empty main window.
  beginExit() {
    if (this.exitStarted !== undefined || this.splash.isDestroyed()) return;
    const now = performance.now();
    const lead = this.liftStarted === undefined ? 0 : Math.min(STARTUP_LIFT_MS, now - this.liftStarted);
    this.exitStarted = now - lead;
    this.timings.dataMs = Math.round(process.uptime() * 1000);
    if (this.splash.isVisible()) this.animateExit(lead);
  }

  private animateExit(lead = 0) {
    void this.splash.webContents.executeJavaScript(
      `document.body.style.setProperty('--offset', '-${lead}ms');
       document.body.classList.add('ready');
       matchMedia('(prefers-reduced-motion: reduce)').matches`,
    ).then(reduced => {
      this.reducedMotion = Boolean(reduced);
      if (reduced) this.reveal?.();
    }, () => {
      this.reducedMotion = true;
      this.reveal?.();
    });
  }

  present(animate = false) {
    if (this.finishing) return;
    this.finishing = true;
    clearTimeout(this.timer);
    this.timings.commitMs = Math.round(process.uptime() * 1000);
    const reveal = () => {
      if (!this.main.isDestroyed()) {
        this.main.show();
        desktopLogger().info("desktop startup timings", {
          ...this.timings, visibleMs: Math.round(process.uptime() * 1000), ready: animate,
        });
      }
      this.dispose();
    };
    if (!animate || this.splash.isDestroyed() || this.reducedMotion) return reveal();
    this.beginExit();
    const remaining = STARTUP_EXIT_MS - (performance.now() - this.exitStarted!);
    if (remaining <= 0) return reveal();
    this.reveal = reveal;
    this.timer = setTimeout(reveal, remaining);
  }

  private dispose() {
    this.reveal = undefined;
    clearTimeout(this.timer);
    if (!this.splash.isDestroyed()) this.splash.destroy();
  }
}
