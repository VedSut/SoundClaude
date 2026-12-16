// Interface size. At 100 % in Windows a 2K or 4K monitor leaves 14 px text tiny,
// so the whole page is zoomed by the height of the monitor the window is on.
// sc.zoom: "auto" (default) | "100" | "115" | "130" | "150" | "175"

export const zoomPick = () => localStorage.getItem("sc.zoom") || "auto";

/** All sizes in Windows' logical pixels. 1080 → 1, 1440 → 1.25, 2160 → 1.75. */
export function zoomFor(monitorH, winW, winH, pick) {
  const auto = pick === "auto";
  const want = auto ? 1 + Math.max(0, monitorH - 1080) * 0.0007 : Number(pick) / 100;
  // never so large that a small window stops fitting the layout
  const fit = Math.max(1, Math.min(winW / (auto ? 1100 : 980), winH / (auto ? 700 : 640)));
  return Math.round(Math.min(want, fit) * 20) / 20;
}

let applied = 1, timer = 0;

export async function applyZoom() {
  const api = window.__TAURI__;
  if (!api?.webview) return;
  try {
    const win = api.window.getCurrentWindow();
    const [monitor, size, scale] = await Promise.all([api.window.currentMonitor(), win.innerSize(), win.scaleFactor()]);
    if (!monitor || !size.width) return;
    const z = zoomFor(monitor.size.height / monitor.scaleFactor, size.width / scale, size.height / scale, zoomPick());
    if (z === applied) return;
    await api.webview.getCurrentWebview().setZoom(z);
    applied = z;
  } catch (e) { console.warn("zoom", e); }
}

export function watchZoom() {
  const win = window.__TAURI__?.window?.getCurrentWindow();
  const later = () => { clearTimeout(timer); timer = setTimeout(applyZoom, 200); };
  win?.onResized(later);
  win?.onMoved(later);              // dragged to another monitor
  return applyZoom();
}
