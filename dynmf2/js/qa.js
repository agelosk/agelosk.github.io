(function () {
    // Synced 2x2 players of held-out views: ground truth, DynMF2, Shape of Motion, MoSca, plus the training camera with SoM's
    // masks where the page shows it. A moment zooms all four views into the same rectangle and loops its frames.
    // Clip frames: each method's render of the held-out camera, all cropped alike; rect = [x0, y0, width] in clip pixels.
    var CLIPS = {
        truck: {
            fps: 15, t0: 0, n: 204, w: 464, h: 236, start: 'walker',
            moments: [
                { id: 'all', label: 'Whole view', t: [0, 203], rate: 1 },
                { id: 'door', label: 'People at the door', t: [16, 64], rate: 0.5, rect: [142, 106, 165] },
                { id: 'walker', label: 'The walker', t: [150, 182], rate: 0.5, rect: [0, 112, 165] },
                { id: 'right', label: 'White car, man behind the sedan', t: [150, 203], rate: 0.5, rect: [226, 98, 238] }
            ]
        },
        skating: {
            fps: 15, t0: 40, n: 45, w: 422, h: 236, start: 'woman',
            moments: [
                { id: 'all', label: 'Whole view', t: [40, 84], rate: 1 },
                { id: 'woman', label: 'The woman behind the pillar', t: [62, 82], rate: 0.5, rect: [0, 100, 150] }
            ]
        },
        umbrella: {
            fps: 15, t0: 16, n: 45, w: 230, h: 130, start: 'grass',
            moments: [{ id: 'grass', label: 'The grass', t: [16, 60], rate: 0.75 }]
        }
    };
    var METHODS = [['gt', 'Ground truth'], ['ours', 'DynMF2'], ['som', 'Shape of Motion'], ['mosca', 'MoSca']];
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text) { e.textContent = text; }
        return e;
    }

    Array.prototype.forEach.call(document.querySelectorAll('.cmp[data-clip]'), function (box) {
        var C = CLIPS[box.getAttribute('data-clip')];
        if (C) { setup(box, C, box.getAttribute('data-clip')); }
    });

    function setup(box, C, name) {
        var base = 'media/qa/' + name + '_';
        var cur = null, userPaused = reduce, loaded = false, inView = false;

        // moment buttons (none when the clip has a single moment)
        var bar = el('div', 'cmp-moments');
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', 'Moment');
        var mbtns = C.moments.map(function (m) {
            var b = el('button');
            b.type = 'button';
            b.textContent = m.label;
            if (m.rect) { var s = el('small', '', 'frames ' + m.t[0] + '–' + m.t[1]); b.appendChild(s); }
            b.addEventListener('click', function () { setMoment(m.id); });
            bar.appendChild(b);
            return b;
        });
        if (C.moments.length > 1) { box.appendChild(bar); }

        // the four views
        var grid = el('div', 'cmp-grid');
        grid.setAttribute('title', 'Click to pause or play');
        var vids = METHODS.map(function (m) {
            var fig = el('figure', 'cmp-panel ' + m[0]);
            fig.style.aspectRatio = C.w + ' / ' + C.h;
            var v = document.createElement('video');
            v.muted = true;
            v.playsInline = true;
            v.setAttribute('playsinline', '');
            v.setAttribute('muted', '');
            v.preload = 'none';
            v.poster = base + m[0] + '.jpg';
            v.setAttribute('data-src', base + m[0] + '.mp4');
            v.setAttribute('aria-label', m[1] + ', held-out camera');
            fig.appendChild(v);
            fig.appendChild(el('span', 'cmp-label', m[1]));
            grid.appendChild(fig);
            return v;
        });
        box.appendChild(grid);
        var maskId = box.getAttribute('data-mask');
        var mask = maskId ? document.getElementById(maskId) : null;
        var all = mask ? vids.concat([mask]) : vids.slice();
        var master = vids[1];

        // controls
        var ctrl = el('div', 'cmp-ctrl');
        var play = el('button', '', 'Pause');
        play.type = 'button';
        var prev = el('button', '', '‹');
        prev.type = 'button';
        prev.setAttribute('aria-label', 'Previous frame');
        var next = el('button', '', '›');
        next.type = 'button';
        next.setAttribute('aria-label', 'Next frame');
        var label = el('span', 'cmp-t', '');
        ctrl.appendChild(play);
        ctrl.appendChild(prev);
        ctrl.appendChild(next);
        ctrl.appendChild(label);
        box.appendChild(ctrl);

        function timeOf(t) { return (t - C.t0 + 0.5) / C.fps; }
        function frameOf(s) { return C.t0 + Math.max(0, Math.min(C.n - 1, Math.floor(s * C.fps + 1e-3))); }
        function seekAll(s) { all.forEach(function (v) { try { v.currentTime = s; } catch (e) {} }); }
        function playAll() { all.forEach(function (v) { var p = v.play(); if (p && p.catch) { p.catch(function () {}); } }); }
        function pauseAll() { all.forEach(function (v) { v.pause(); }); }
        function load() {
            if (loaded) { return; }
            loaded = true;
            all.forEach(function (v) {
                var src = v.getAttribute('data-src');
                if (src) { v.src = src; v.preload = 'auto'; v.load(); }
            });
            all.forEach(function (v) { v.addEventListener('loadedmetadata', function () { v.playbackRate = cur.rate; try { v.currentTime = timeOf(cur.t[0]); } catch (e) {} }, { once: true }); });
        }
        function setPaused(p) {
            userPaused = p;
            play.textContent = p ? 'Play' : 'Pause';
            if (p) { pauseAll(); } else if (inView && loaded) { playAll(); }
        }
        function setMoment(id) {
            cur = C.moments.filter(function (m) { return m.id === id; })[0];
            mbtns.forEach(function (b, i) { b.setAttribute('aria-pressed', C.moments[i] === cur ? 'true' : 'false'); });
            var tf = 'none';
            if (cur.rect) {
                var s = C.w / cur.rect[2];
                tf = 'scale(' + s + ') translate(' + (-cur.rect[0] / C.w * 100) + '%, ' + (-cur.rect[1] / C.h * 100) + '%)';
            }
            vids.forEach(function (v) { v.style.transform = tf; v.playbackRate = cur.rate; });
            if (mask) { mask.playbackRate = cur.rate; }
            if (loaded) { seekAll(timeOf(cur.t[0])); if (!userPaused && inView) { playAll(); } }
            label.textContent = 'frame ' + cur.t[0];
        }
        function step(d) {
            setPaused(true);
            var t = Math.max(cur.t[0], Math.min(cur.t[1], frameOf(master.currentTime) + d));
            seekAll(timeOf(t));
            label.textContent = 'frame ' + t;
        }

        play.addEventListener('click', function () { setPaused(!userPaused); });
        prev.addEventListener('click', function () { step(-1); });
        next.addEventListener('click', function () { step(1); });
        grid.addEventListener('click', function () { setPaused(!userPaused); });

        // keep the views on the master's frame and loop the moment's frames
        (function follow() {
            if (inView && loaded && cur && master.readyState >= 2) {
                var end = (cur.t[1] - C.t0 + 1) / C.fps;
                if (master.ended || master.currentTime >= end - 0.25 / C.fps) {
                    seekAll(timeOf(cur.t[0]));
                    if (!userPaused) { playAll(); }
                } else if (!master.paused && !master.seeking) {
                    all.forEach(function (v) {
                        if (v === master || v.seeking || v.readyState < 2) { return; }
                        if (v.paused) { var p = v.play(); if (p && p.catch) { p.catch(function () {}); } }
                        if (Math.abs(v.currentTime - master.currentTime) > 0.6 / C.fps) { v.currentTime = master.currentTime; }
                    });
                }
                if (!master.seeking) { label.textContent = 'frame ' + frameOf(master.currentTime); }
            }
            window.requestAnimationFrame(follow);
        })();

        // load and play only near the screen
        var watch = mask ? [box, mask] : [box];
        var seen = watch.map(function () { return false; });
        var io = new IntersectionObserver(function (entries) {
            entries.forEach(function (e) { seen[watch.indexOf(e.target)] = e.isIntersecting; });
            var now = seen.some(Boolean);
            if (now && !inView) {
                inView = true;
                load();
                if (!userPaused) { playAll(); }
            } else if (!now && inView) {
                inView = false;
                pauseAll();
            }
        }, { rootMargin: '150px 0px' });
        watch.forEach(function (w) { io.observe(w); });

        setMoment(C.start);
        setPaused(userPaused);
    }
})();
