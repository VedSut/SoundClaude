// Keep the native lens aligned when insets, orientation or player layout change.
const root = document.documentElement;
const panels = {dock:".dock", tabs:".side", search:".titlebar .search"};
const app = document.querySelector("#app");
let last = "off", frame;
function measure() {
  const bridge = window.GlassBridge;
  if (!bridge) return;
  let next = "off";
  if (!document.hidden && root.dataset.theme === "glass" && !document.body.classList.contains("booting") &&
      document.querySelector("#stage").hidden && !document.querySelector("dialog[open]")) {
    const data = {width:innerWidth};
    for (const [key, selector] of Object.entries(panels)) {
      const r = document.querySelector(selector).getBoundingClientRect();
      data[key] = [r.x, r.y, r.width, r.height];
    }
    next = JSON.stringify(data);
  }
  if (last !== next) { bridge.postMessage(next); last = next; }
}
function schedule() {
  cancelAnimationFrame(frame);
  if (document.hidden) return;
  frame = requestAnimationFrame(measure);
}
const resize = new ResizeObserver(schedule);
resize.observe(app);
for (const selector of Object.values(panels)) resize.observe(document.querySelector(selector));
const changes = new MutationObserver(schedule);
changes.observe(document.querySelector("#stage"), {attributes:true,attributeFilter:["hidden"]});
changes.observe(document.body, {attributes:true,attributeFilter:["class"]});
changes.observe(app, {childList:true});
document.addEventListener("themechange", schedule);
document.addEventListener("visibilitychange", () => document.hidden ? measure() : schedule());
window.addEventListener("resize",schedule);
schedule();
