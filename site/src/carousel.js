// Carousels on the start page (quotes, sport photos): swipe or the dots; it moves on by itself every 7 seconds. A swipe
// or a dot pauses it for 15 seconds, keyboard focus inside it until the focus leaves; it stays still for visitors who
// prefer reduced motion. data-label and data-item name the
// carousel and its items for screen readers. Without JavaScript the quotes stand one below the other and the photos
// stay a swipeable strip (style.css).
(function () {
  document.querySelectorAll("[data-carousel]").forEach(function (list) {
    var items = Array.prototype.slice.call(list.children);
    if (items.length < 2) return;
    var de = document.documentElement.lang === "de";
    list.setAttribute("role", "region");
    list.setAttribute("aria-roledescription", de ? "Karussell" : "carousel");
    list.setAttribute("aria-label", list.dataset.label || (de ? "Zitate" : "Quotes"));
    var itemName = list.dataset.item || (de ? "Zitat" : "quote");
    list.tabIndex = 0;
    var dots = document.createElement("div");
    dots.className = "quote-dots";
    // data-progress: the current dot is a bar that fills until the next item comes
    var progress = list.hasAttribute("data-progress");
    if (progress) dots.classList.add("progress-dots");
    var buttons = items.map(function (item, i) {
      item.setAttribute("role", "group");
      item.setAttribute("aria-roledescription", itemName);
      item.setAttribute("aria-label", (i + 1) + " / " + items.length);
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", itemName.charAt(0).toUpperCase() + itemName.slice(1) + " " + (i + 1));
      b.addEventListener("click", function () {
        hold();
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
      if (timer) run();
    }
    // Restarts the bar of the current dot (it fills in the time until the next item)
    function run() {
      if (!progress) return;
      buttons.forEach(function (b) {
        b.removeAttribute("data-run");
      });
      void buttons[current].offsetWidth;
      buttons[current].setAttribute("data-run", "");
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
    var resume = null;
    var focused = false;
    function stop() {
      if (timer) clearInterval(timer);
      timer = null;
      buttons.forEach(function (b) {
        b.removeAttribute("data-run");
      });
    }
    function start() {
      if (reduced || timer || focused || resume || document.hidden) return;
      timer = setInterval(function () {
        go(current + 1);
      }, 7000);
      run();
    }
    // The visitor moved it: wait a little before moving on
    function hold() {
      stop();
      clearTimeout(resume);
      resume = setTimeout(function () {
        resume = null;
        start();
      }, 15000);
    }
    list.addEventListener("touchstart", hold, { passive: true });
    list.addEventListener("wheel", function (e) {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) hold();
    }, { passive: true });
    // Keyboard focus (not a mouse click) stops it until the focus leaves
    list.parentNode.addEventListener("focusin", function (e) {
      if (e.target.matches(":focus-visible")) {
        focused = true;
        stop();
      }
    });
    list.parentNode.addEventListener("focusout", function () {
      focused = false;
      start();
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) stop();
      else start();
    });
    // Lazy photos further along load once the page has loaded, so a slide is never empty when it comes into view
    function loadAll() {
      list.querySelectorAll("img[loading=lazy]").forEach(function (img) {
        img.loading = "eager";
      });
    }
    if (document.readyState === "complete") loadAll();
    else window.addEventListener("load", loadAll);
    mark();
    start();
  });
})();
