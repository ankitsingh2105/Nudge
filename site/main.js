/* nudge.site — progressive enhancement only. The page reads fine without this file. */
(function () {
  'use strict';

  var doc = document;
  doc.documentElement.classList.add('js');

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- screenshot tabs ---------- */
  (function tabs() {
    var list = doc.querySelector('#shots [role="tablist"]');
    if (!list) return;
    var tabsEls = Array.prototype.slice.call(list.querySelectorAll('[role="tab"]'));
    var panels = tabsEls.map(function (t) {
      return doc.getElementById(t.getAttribute('aria-controls'));
    });

    function select(i, focus) {
      tabsEls.forEach(function (t, n) {
        var on = n === i;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        panels[n].hidden = !on;
      });
      if (focus) {
        tabsEls[i].focus();
        if (tabsEls[i].scrollIntoView) {
          tabsEls[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
    }

    panels.forEach(function (p, n) {
      p.setAttribute('role', 'tabpanel');
      p.setAttribute('aria-labelledby', tabsEls[n].id);
      p.tabIndex = 0;
    });

    tabsEls.forEach(function (t, n) {
      t.addEventListener('click', function () {
        select(n, false);
      });
      t.addEventListener('keydown', function (e) {
        var next = null;
        if (e.key === 'ArrowRight') next = (n + 1) % tabsEls.length;
        else if (e.key === 'ArrowLeft') next = (n - 1 + tabsEls.length) % tabsEls.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabsEls.length - 1;
        if (next === null) return;
        e.preventDefault();
        select(next, true);
      });
    });

    list.hidden = false;
    select(0, false);
  })();

  /* ---------- copy buttons on code blocks ---------- */
  (function copyButtons() {
    var pres = doc.querySelectorAll('pre');
    Array.prototype.forEach.call(pres, function (pre) {
      var code = pre.querySelector('code');
      if (!code) return;

      var box = doc.createElement('div');
      box.className = 'code';
      pre.parentNode.insertBefore(box, pre);
      box.appendChild(pre);

      var btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'copy';
      btn.textContent = 'copy';
      btn.setAttribute('aria-live', 'polite');
      box.appendChild(btn);

      var timer;
      function flash(label, ok) {
        btn.textContent = label;
        btn.classList.toggle('is-done', ok);
        clearTimeout(timer);
        timer = setTimeout(function () {
          btn.textContent = 'copy';
          btn.classList.remove('is-done');
        }, 1800);
      }

      function fallback(text) {
        var ta = doc.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        ta.select();
        var ok = false;
        try {
          ok = doc.execCommand('copy');
        } catch (err) {
          ok = false;
        }
        doc.body.removeChild(ta);
        return ok;
      }

      btn.addEventListener('click', function () {
        var text = code.textContent;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            function () {
              flash('[x] copied', true);
            },
            function () {
              var ok = fallback(text);
              flash(ok ? '[x] copied' : 'select and copy', ok);
            }
          );
        } else {
          var ok = fallback(text);
          flash(ok ? '[x] copied' : 'select and copy', ok);
        }
      });
    });
  })();

  /* ---------- the bot: hop and say the next nudge ---------- */
  (function bot() {
    var blob = doc.getElementById('hero-blob');
    var bubble = doc.getElementById('bubble');
    var text = doc.getElementById('bubble-text');
    if (!blob || !bubble || !text) return;

    var lines = [
      'maya mentioned you in #design',
      'design review in 5 min',
      'task due: send the invoice',
      "time's up: tea",
      'hi! you have a meet to join',
      'priya replied to your comment'
    ];
    var i = 0;
    var timer = null;

    blob.addEventListener('animationend', function () {
      blob.classList.remove('is-hop');
    });

    function next() {
      i = (i + 1) % lines.length;
      bubble.classList.add('is-out');
      setTimeout(function () {
        text.textContent = lines[i];
        bubble.classList.remove('is-out');
        blob.classList.remove('is-hop');
        void blob.getBoundingClientRect(); // restart the animation
        blob.classList.add('is-hop');
      }, 200);
    }

    function start() {
      if (timer || (reduceMotion && reduceMotion.matches) || doc.hidden) return;
      timer = setInterval(next, 3800);
    }
    function stop() {
      clearInterval(timer);
      timer = null;
    }

    doc.addEventListener('visibilitychange', function () {
      if (doc.hidden) stop();
      else start();
    });
    if (reduceMotion) {
      var onChange = function () {
        if (reduceMotion.matches) stop();
        else start();
      };
      if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', onChange);
      else if (reduceMotion.addListener) reduceMotion.addListener(onChange);
    }
    start();
  })();
})();

/* Theme toggle: follows the system until the visitor picks one, then remembers it. */
(function () {
  var btn = document.getElementById('theme-toggle');
  if (!btn) return;
  var root = document.documentElement;
  var label = btn.querySelector('[data-theme-label]');
  var mq = window.matchMedia('(prefers-color-scheme: light)');
  function current() {
    return root.getAttribute('data-theme') || (mq.matches ? 'light' : 'dark');
  }
  function paint() {
    var next = current() === 'light' ? 'dark' : 'light';
    label.textContent = next;
    btn.setAttribute('aria-label', 'Switch to ' + next + ' theme');
    var meta = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < meta.length; i++) meta[i].setAttribute('content', current() === 'light' ? '#f8f7f2' : '#08080b');
  }
  btn.addEventListener('click', function () {
    var next = current() === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('nudge-theme', next); } catch (e) {}
    paint();
  });
  if (mq.addEventListener) mq.addEventListener('change', paint);
  paint();
})();
