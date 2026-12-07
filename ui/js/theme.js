// Runs before first paint so the window never flashes the wrong theme.
// sc.theme: "system" (default) | "light" | "dark"
(function () {
  var mq = matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    var pick = localStorage.getItem("sc.theme") || "system";
    var dark = pick === "dark" || (pick === "system" && mq.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.dispatchEvent(new CustomEvent("themechange"));
  }
  window.scTheme = {
    get: function () { return localStorage.getItem("sc.theme") || "system"; },
    set: function (v) { localStorage.setItem("sc.theme", v); apply(); },
  };
  mq.addEventListener("change", apply);
  apply();
})();
