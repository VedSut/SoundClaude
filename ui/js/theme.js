// Runs before first paint so the window never flashes the wrong theme.
// sc.theme: "system" (default) | "light" | "dark" | "oled" | "xmas" | "sakura" | "term" | "cover" | "glass"
(function () {
  var mq = matchMedia("(prefers-color-scheme: dark)");
  var own = ["light", "dark", "oled", "xmas", "sakura", "term", "cover", "glass"];
  // colours the "cover" theme took from the artwork (found by cover.js)
  var taken = [];
  function paint(pick) {
    var root = document.documentElement.style, vars = {};
    taken.forEach(function (k) { root.removeProperty(k); });
    taken = [];
    if (pick !== "cover") return;
    try { vars = JSON.parse(localStorage.getItem("sc.coverVars") || "{}") || {}; } catch (e) {}
    for (var k in vars) if (/^--[a-z-]+$/.test(k) && /^#[0-9a-f]{6}$/i.test(vars[k])) { root.setProperty(k, vars[k]); taken.push(k); }
  }
  function apply() {
    var pick = localStorage.getItem("sc.theme");
    if (own.indexOf(pick) < 0) pick = mq.matches ? "dark" : "light";
    document.documentElement.dataset.theme = pick;
    paint(pick);
    document.dispatchEvent(new CustomEvent("themechange"));
  }
  window.scTheme = {
    get: function () { return localStorage.getItem("sc.theme") || "system"; },
    set: function (v) { localStorage.setItem("sc.theme", v); apply(); },
    cover: function (vars) { localStorage.setItem("sc.coverVars", JSON.stringify(vars)); apply(); },
  };
  mq.addEventListener("change", apply);
  // the mini player is another window: it follows the pick through storage
  addEventListener("storage", function (e) { if (e.key === "sc.theme" || e.key === "sc.coverVars") apply(); });
  apply();
})();
