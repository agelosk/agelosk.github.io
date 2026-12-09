(function () {
    // Teaser: one clip holds the input video (top half) and the motions (bottom half), so both sides always show the same
    // frame. The canvas draws the motions everywhere and the input left of the divider; drag, click or use the arrow keys.
    var stage = document.getElementById('hero-stage');
    if (!stage) { return; }
    var video = document.getElementById('hero-video');
    var canvas = document.getElementById('hero-canvas');
    var ctx = canvas.getContext('2d');
    var divider = document.getElementById('hero-divider');
    var tagL = document.getElementById('hero-left');
    var tagR = document.getElementById('hero-right');
    var btn = document.getElementById('hero-play');
    var knob = divider.querySelector('.hero-knob');
    var W = 960, H = 600;                  // one half of the clip
    var pos = 1;                           // share of the width that shows the input, from the left
    var anim = 0, dragging = false, introDone = false, userPaused = false, visible = false;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var poster = new Image();
    poster.onload = draw;
    poster.src = video.getAttribute('poster');
    var ICON_PAUSE = '<svg viewBox="0 0 14 14" fill="currentColor"><rect x="2" y="1" width="3.5" height="12"/><rect x="8.5" y="1" width="3.5" height="12"/></svg>';
    var ICON_PLAY = '<svg viewBox="0 0 14 14" fill="currentColor"><path d="M3 1l10 6-10 6z"/></svg>';

    function source() {
        if (video.readyState >= 2 && video.videoWidth) { return video; }
        return poster.complete && poster.naturalWidth ? poster : null;
    }

    function draw() {
        var src = source();
        if (!src) { return; }
        var cw = canvas.width, ch = canvas.height, x = Math.round(pos * cw);
        ctx.drawImage(src, 0, H, W, H, 0, 0, cw, ch);
        if (x > 0) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, x, ch);
            ctx.clip();
            ctx.drawImage(src, 0, 0, W, H, 0, 0, cw, ch);
            ctx.restore();
        }
    }

    function size() {
        var r = stage.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(r.width * d));
        canvas.height = Math.max(1, Math.round(r.height * d));
        setPos(pos);
    }

    function setPos(p) {
        pos = Math.max(0, Math.min(1, p));
        divider.style.left = (pos * 100) + '%';
        // keep the round handle whole at the edges; the line itself goes all the way
        var w = stage.clientWidth, x = pos * w, r = 21;
        knob.style.transform = 'translateX(' + (Math.max(0, r - x) - Math.max(0, x - (w - r))) + 'px)';
        divider.setAttribute('aria-valuenow', String(Math.round(pos * 100)));
        divider.setAttribute('aria-valuetext', Math.round(pos * 100) + '% input video');
        tagL.classList.toggle('off', pos < 0.14);           // dimmed while its side is nearly closed; a click opens it
        tagR.classList.toggle('off', pos > 0.86);
        draw();
    }

    function animateTo(p, ms) {
        cancelAnimationFrame(anim);
        if (reduce) { setPos(p); return; }
        var from = pos, t0 = performance.now();
        (function step(now) {
            var u = Math.min(1, (now - t0) / ms), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
            setPos(from + (p - from) * e);
            if (u < 1) { anim = requestAnimationFrame(step); }
        })(t0);
    }

    function setPaused(p) {
        userPaused = p;
        btn.innerHTML = p ? ICON_PLAY : ICON_PAUSE;
        btn.setAttribute('aria-label', p ? 'Play the video' : 'Pause the video');
        if (p) { video.pause(); } else if (visible) { var q = video.play(); if (q && q.catch) { q.catch(function () {}); } }
    }

    // redraw on every new frame of the clip
    if ('requestVideoFrameCallback' in video) {
        (function onFrame() { draw(); video.requestVideoFrameCallback(onFrame); })();
    } else {
        (function loop() { if (!video.paused) { draw(); } requestAnimationFrame(loop); })();
    }
    video.addEventListener('loadeddata', draw);
    video.addEventListener('seeked', draw);

    function fromEvent(e) {
        var r = stage.getBoundingClientRect();
        setPos((e.clientX - r.left) / r.width);
    }
    stage.addEventListener('pointerdown', function (e) {
        if (e.target.closest('button')) { return; }
        dragging = true;
        introDone = true;
        cancelAnimationFrame(anim);
        try { stage.setPointerCapture(e.pointerId); } catch (err) {}
        fromEvent(e);
    });
    stage.addEventListener('pointermove', function (e) { if (dragging) { fromEvent(e); } });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) {
        stage.addEventListener(n, function () { dragging = false; });
    });
    divider.addEventListener('keydown', function (e) {
        var k = e.key, step = e.shiftKey ? 0.2 : 0.05;
        if (k === 'ArrowLeft' || k === 'ArrowDown') { setPos(pos - step); }
        else if (k === 'ArrowRight' || k === 'ArrowUp') { setPos(pos + step); }
        else if (k === 'Home') { setPos(0); }
        else if (k === 'End') { setPos(1); }
        else { return; }
        introDone = true;
        cancelAnimationFrame(anim);
        e.preventDefault();
    });
    tagL.addEventListener('click', function () { introDone = true; animateTo(1, 650); });
    tagR.addEventListener('click', function () { introDone = true; animateTo(0, 650); });
    btn.addEventListener('click', function () { setPaused(!userPaused); });

    new ResizeObserver(size).observe(stage);

    // Play while on screen. The first time the teaser is seen, the divider sweeps in from the right to the middle.
    new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
        if (visible) {
            if (!userPaused) { var q = video.play(); if (q && q.catch) { q.catch(function () {}); } }
            if (!introDone) {
                introDone = true;
                setTimeout(function () { if (!dragging) { animateTo(0.5, 1500); } }, reduce ? 0 : 700);
            }
        } else {
            video.pause();
        }
    }, { threshold: 0.25 }).observe(stage);

    setPaused(reduce);
    setPos(1);
    size();
})();
