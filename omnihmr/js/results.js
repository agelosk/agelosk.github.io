// Population tabs for the Results section: show that population's paper figure and supplementary figure.
(function () {
    var tabs = document.getElementById('pop-tabs');
    if (!tabs) return;
    var buttons = Array.prototype.slice.call(tabs.querySelectorAll('[data-tab]'));
    var panels = Array.prototype.slice.call(document.querySelectorAll('.pop-panel'));

    function show(key, focus) {
        buttons.forEach(function (b) {
            var on = b.getAttribute('data-tab') === key;
            b.classList.toggle('active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
            b.tabIndex = on ? 0 : -1;
            if (on && focus) b.focus();
        });
        panels.forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== key; });
    }

    buttons.forEach(function (b, i) {
        b.addEventListener('click', function () { show(b.getAttribute('data-tab')); });
        b.addEventListener('keydown', function (ev) {
            var d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
            if (!d) return;
            ev.preventDefault();
            var next = buttons[(i + d + buttons.length) % buttons.length];
            show(next.getAttribute('data-tab'), true);
        });
    });
    show(buttons[0].getAttribute('data-tab'));
})();
