// Click any img.zoomable to open it full screen. Wheel or pinch to zoom, drag to pan, double-click to
// toggle 1x/2.5x, +/- and 0 on the keyboard, Esc or the backdrop to close.
(function () {
    var imgs = document.querySelectorAll('img.zoomable');
    if (!imgs.length) return;

    var box = document.createElement('div');
    box.className = 'zoom-box';
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Zoomed figure');
    box.innerHTML =
        '<div class="zoom-stage"><img alt=""></div>' +
        '<div class="zoom-bar">' +
        '<button type="button" data-z="out" aria-label="Zoom out">&minus;</button>' +
        '<button type="button" data-z="fit" aria-label="Fit to screen">Fit</button>' +
        '<button type="button" data-z="in" aria-label="Zoom in">+</button>' +
        '<button type="button" data-z="close" aria-label="Close">&times;</button>' +
        '</div>' +
        '<p class="zoom-hint">Scroll or pinch to zoom, drag to pan, Esc to close</p>';
    document.body.appendChild(box);
    var stage = box.querySelector('.zoom-stage');
    var big = stage.querySelector('img');

    var s = 1, x = 0, y = 0, fit = 1, lastFocus = null;
    var pts = {}, startDist = 0, startS = 1, startMid = null, dragFrom = null, moved = false;

    function apply() { big.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + s + ')'; }
    function clamp() {
        var w = big.naturalWidth * s, h = big.naturalHeight * s;
        var W = stage.clientWidth, H = stage.clientHeight;
        x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, x));
        y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, y));
    }
    function zoomAt(ns, cx, cy) {
        ns = Math.max(fit, Math.min(fit * 8, ns));
        x = cx - (cx - x) * ns / s;
        y = cy - (cy - y) * ns / s;
        s = ns; clamp(); apply();
    }
    function center() { return [stage.clientWidth / 2, stage.clientHeight / 2]; }
    function fitView() {
        fit = Math.min(stage.clientWidth / big.naturalWidth, stage.clientHeight / big.naturalHeight, 1);
        s = fit; x = 0; y = 0; clamp(); apply();
    }

    function open(src, alt) {
        lastFocus = document.activeElement;
        big.alt = alt || '';
        box.hidden = false;
        document.body.classList.add('zoom-open');
        var ready = function () { fitView(); };
        big.onload = ready;
        big.src = src;
        if (big.complete && big.naturalWidth) ready();
        box.querySelector('[data-z="close"]').focus();
    }
    function close() {
        box.hidden = true;
        document.body.classList.remove('zoom-open');
        big.removeAttribute('src');
        if (lastFocus) lastFocus.focus();
    }

    Array.prototype.forEach.call(imgs, function (im) {
        im.tabIndex = 0;
        im.setAttribute('role', 'button');
        im.title = 'Click to zoom';
        im.addEventListener('click', function () { open(im.currentSrc || im.src, im.alt); });
        im.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(im.currentSrc || im.src, im.alt); }
        });
    });

    box.querySelector('.zoom-bar').addEventListener('click', function (ev) {
        var z = ev.target.getAttribute('data-z'); if (!z) return;
        var c = center();
        if (z === 'in') zoomAt(s * 1.5, c[0], c[1]);
        if (z === 'out') zoomAt(s / 1.5, c[0], c[1]);
        if (z === 'fit') fitView();
        if (z === 'close') close();
    });
    stage.addEventListener('wheel', function (ev) {
        ev.preventDefault();
        var r = stage.getBoundingClientRect();
        zoomAt(s * Math.exp(-ev.deltaY * 0.0015), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    stage.addEventListener('dblclick', function (ev) {
        var r = stage.getBoundingClientRect();
        if (s > fit * 1.05) fitView(); else zoomAt(fit * 2.5, ev.clientX - r.left, ev.clientY - r.top);
    });

    stage.addEventListener('pointerdown', function (ev) {
        stage.setPointerCapture(ev.pointerId);
        pts[ev.pointerId] = [ev.clientX, ev.clientY];
        var ids = Object.keys(pts);
        moved = false;
        if (ids.length === 1) dragFrom = [ev.clientX - x, ev.clientY - y, ev.clientX, ev.clientY];
        if (ids.length === 2) {
            var a = pts[ids[0]], b = pts[ids[1]], r = stage.getBoundingClientRect();
            startDist = Math.hypot(a[0] - b[0], a[1] - b[1]); startS = s;
            startMid = [(a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top];
        }
    });
    stage.addEventListener('pointermove', function (ev) {
        if (!pts[ev.pointerId]) return;
        pts[ev.pointerId] = [ev.clientX, ev.clientY];
        var ids = Object.keys(pts);
        if (ids.length === 2 && startDist) {
            var a = pts[ids[0]], b = pts[ids[1]];
            zoomAt(startS * Math.hypot(a[0] - b[0], a[1] - b[1]) / startDist, startMid[0], startMid[1]);
            moved = true;
        } else if (ids.length === 1 && dragFrom) {
            if (Math.abs(ev.clientX - dragFrom[2]) + Math.abs(ev.clientY - dragFrom[3]) > 3) moved = true;
            x = ev.clientX - dragFrom[0]; y = ev.clientY - dragFrom[1]; clamp(); apply();
        }
    });
    function up(ev) {
        delete pts[ev.pointerId];
        var ids = Object.keys(pts);
        if (ids.length < 2) startDist = 0;
        if (ids.length === 1) { var p = pts[ids[0]]; dragFrom = [p[0] - x, p[1] - y, p[0], p[1]]; }
        if (!ids.length) dragFrom = null;
    }
    stage.addEventListener('pointerup', function (ev) {
        var onImage = ev.target === big;
        up(ev);
        // a plain click on the dark backdrop (not a drag, not the figure) closes
        if (!moved && !onImage && !Object.keys(pts).length) close();
    });
    stage.addEventListener('pointercancel', up);

    document.addEventListener('keydown', function (ev) {
        if (box.hidden) return;
        var c = center();
        if (ev.key === 'Escape') close();
        else if (ev.key === '+' || ev.key === '=') zoomAt(s * 1.5, c[0], c[1]);
        else if (ev.key === '-') zoomAt(s / 1.5, c[0], c[1]);
        else if (ev.key === '0') fitView();
        else if (ev.key === 'Tab') {
            // keep focus inside the viewer
            var f = box.querySelectorAll('button'), first = f[0], last = f[f.length - 1];
            if (ev.shiftKey && document.activeElement === first) { last.focus(); ev.preventDefault(); }
            else if (!ev.shiftKey && document.activeElement === last) { first.focus(); ev.preventDefault(); }
        }
    });
    window.addEventListener('resize', function () { if (!box.hidden) fitView(); });
})();
