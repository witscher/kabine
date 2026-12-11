// Quote carousel on the start page: swipe or the dots; it moves on by itself every 7 seconds unless the visitor
// prefers reduced motion, points at it, focuses it or has touched it. Without JavaScript the quotes stand one
// below the other (style.css, .js).
(function () {
  document.querySelectorAll("[data-carousel]").forEach(function (list) {
    var items = Array.prototype.slice.call(list.children);
    if (items.length < 2) return;
    var de = document.documentElement.lang === "de";
    list.setAttribute("role", "region");
    list.setAttribute("aria-roledescription", de ? "Karussell" : "carousel");
    list.setAttribute("aria-label", de ? "Zitate" : "Quotes");
    list.tabIndex = 0;
    var dots = document.createElement("div");
    dots.className = "quote-dots";
    var buttons = items.map(function (item, i) {
      item.setAttribute("role", "group");
      item.setAttribute("aria-roledescription", de ? "Zitat" : "quote");
      item.setAttribute("aria-label", (i + 1) + " / " + items.length);
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", (de ? "Zitat " : "Quote ") + (i + 1));
      b.addEventListener("click", function () {
        stop();
        go(i);
      });
      dots.appendChild(b);
      return b;
    });
    list.parentNode.insertBefore(dots, list.nextSibling);
    var current = 0;
    function go(i) {
      current = (i + items.length) % items.length;
      list.scrollTo({ left: current * list.clientWidth, behavior: reduced ? "auto" : "smooth" });
      mark();
    }
    function mark() {
      buttons.forEach(function (b, i) {
        b.setAttribute("aria-current", i === current ? "true" : "false");
      });
    }
    // Swiping: the dot follows the quote in view
    list.addEventListener("scroll", function () {
      var i = Math.round(list.scrollLeft / list.clientWidth);
      if (i !== current && items[i]) {
        current = i;
        mark();
      }
    }, { passive: true });
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var timer = null;
    var paused = false;
    function stop() {
      if (timer) clearInterval(timer);
      timer = null;
    }
    function start() {
      if (reduced || timer || paused) return;
      timer = setInterval(function () {
        go(current + 1);
      }, 7000);
    }
    ["mouseenter", "focusin"].forEach(function (e) {
      list.parentNode.addEventListener(e, stop);
    });
    ["mouseleave", "focusout"].forEach(function (e) {
      list.parentNode.addEventListener(e, start);
    });
    list.addEventListener("touchstart", function () {
      paused = true;
      stop();
    }, { passive: true });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stop();
      else start();
    });
    mark();
    start();
  });
})();
