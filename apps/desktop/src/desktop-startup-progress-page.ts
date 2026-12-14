// Keep the reveal deadline and the last ripple frame in sync.
export const STARTUP_EXIT_MS = 180;
// Let the logo rise during the workspace read. The dive and ripple still
// start only once workspace data is ready.
export const STARTUP_LIFT_MS = 90;
const diveMs = 154;
const impactMs = 106;

/** Kept separate from Electron so the startup screen can be rendered for review. */
export function startupProgressHtml(themeCss: string, theme: string, appName: string, iconDataUrl: string): string {
  const escapedName = appName.replace(/^openpond/i, "OpenPond").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!,
  );
  const glints = Array.from({ length: 135 }, (_, i) => {
    const x = (i * 73) % 103 - 3;
    const y = (i / 135) ** 2;
    const light = Math.abs(x - 46) < 14;
    return `<i style="left:${x}%;top:${y * 100}%;width:${5 + (i * 17 % 39)}px;opacity:${(light ? .54 : .19) * (1 - y)}"></i>`;
  }).join("");
  return `<!doctype html><html data-theme="${theme === "dark" ? "dark" : "light"}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${escapedName}</title><style>
${themeCss}
/* Sunset artwork, with the horizon and its reflection sharing one light source. */
body {
  margin: 0; overflow: hidden; color: white; text-align: center; -webkit-app-region: drag;
  font-family: system-ui, sans-serif; user-select: none;
  background: radial-gradient(ellipse 61% 47% at 50% 58%, var(--pond-sun) 0%, var(--pond-light) 18%, var(--pond-haze) 42%, transparent 80%),
    linear-gradient(var(--pond-sky), var(--pond-dusk) 24%, var(--pond-mist) 45%, var(--pond-horizon) 57.9%, var(--pond-shore) 58%, var(--pond-water) 68%, var(--pond-depth) 96%);
}
main { height: 100vh; }
.water { position: absolute; inset: 58% 0 0; overflow: hidden;
  background: radial-gradient(ellipse 25% 105% at top, var(--pond-reflection), transparent 70%); }
.water i { position:absolute; height:1px; border-radius: 50%; background: currentColor; }
.water b { position:absolute; top: 19%; left:50%; width:180px; height:24px; margin:-12px -90px;
  border-radius:50%; border:1px solid var(--pond-wave); animation: wave 3s ease-out infinite; }
.water b:nth-child(2) { animation-delay:-1.5s; }
.water b:nth-child(3) { opacity:0; animation:none; }
h1 { position:absolute; top:12%; width:100%; margin:0; font-size:26px; font-weight:600; letter-spacing:-1.2px; }
.logo { position:absolute; inset:0 0 34%; overflow:hidden; }
img { position:absolute; bottom:18px; left:50%; margin-left:-36px; width:72px; height:72px;
  filter:drop-shadow(0 6px 7px var(--pond-shadow)); animation:float 2.6s ease-in-out infinite; }
.lifting img { animation:lift ${STARTUP_LIFT_MS}ms ease-in both; }
.ready img { animation:dive ${diveMs}ms ease-in both; animation-delay:var(--offset, 0ms); }
.ready .water b:nth-child(3) { animation:wave ${STARTUP_EXIT_MS - impactMs}ms calc(${impactMs}ms + var(--offset, 0ms)) ease-out; }
.progress { position:absolute; bottom:7%; width:100%; }
p { margin:0 14px; font-size:12px; line-height:1.4; }
.startup-status { opacity:.82; }
progress { width: 200px; height: 4px; accent-color: white; }
@keyframes float { 50% { transform:translateY(-13px); } }
@keyframes lift { from { transform:translateY(-6px); } to { transform:translateY(-27px); } }
@keyframes dive { 0% { transform:translateY(-6px); } ${STARTUP_LIFT_MS / diveMs * 100}% { transform:translateY(-27px); } 100% { transform:translateY(95px) scale(.62,1.1); } }
@keyframes wave { from { transform:scale(.17); opacity:0; } 22% { opacity:.95; } to { transform:scale(1.65); opacity:0; } }
@media (prefers-reduced-motion: reduce) { .water b, img, .lifting img, .ready img, .ready .water b:nth-child(3) { animation:none; } }
</style></head><body><main role="status" aria-live="polite">
<div class="water" aria-hidden="true"><b></b><b></b><b></b>${glints}</div>
<h1>${escapedName}</h1><div class="logo"><img alt="" src="${iconDataUrl}"></div>
<div class="progress"><p class="startup-status" id="openpond-startup-message">Starting OpenPond…</p>
<progress id="openpond-startup-progress" max="100" hidden aria-label="Saving recovery copy"></progress></div>
</main></body></html>`;
}
