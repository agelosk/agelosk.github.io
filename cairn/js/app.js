(function () {
    // Two pickers: per scene, pi0.5 alone (left) and pi0.5 + Cairn (right), two clips of one length kept in sync.
    var players = [
        {
            id: 'sim-player', dir: 'img/rollouts/', start: 'pillar',
            scenes: [
                { key: 'pillar', label: 'Bottle, pillar', caption: 'The long bottle goes into the basket. Alone, the arm runs into the pillar; steered, it carries the bottle around the pillar and into the basket.' },
                { key: 'pole', label: 'Box, pole', caption: 'The long box goes into the basket, past a pole. Alone, the box hits the pole; steered, it is lifted past it and turned for the basket.' },
                { key: 'wall', label: 'Juice, wall', caption: 'The orange juice goes onto the stove, behind a wall. Alone, the carton hits the wall; steered, it is carried over the wall onto the stove.' },
                { key: 'block', label: 'Box, block', caption: 'The long box goes on top of the cabinet. Alone, the arm runs into the block; steered, the box is carried over it onto the cabinet.' },
                { key: 'cookies', label: 'Cookies, pillar', caption: 'The cookies go onto the stove, with a pillar on the way. Alone, the arm runs into the pillar; steered, it passes beside the pillar to the stove.' },
                { key: 'gate', label: 'Box, gate', caption: 'The long box goes on top of the cabinet, through a gate. Alone, the arm hits the gate; steered, the box is carried through it.' }
            ]
        },
        {
            id: 'real-player', dir: 'img/real/', start: 'box',
            scenes: [
                { key: 'box', label: 'Box in the way', caption: '&ldquo;Put the cube in the bowl&rdquo;, with a 27&nbsp;cm box in the way. Alone, &pi;<sub>0.5</sub> runs the cube into the box; steered, it clears the box. Over ten trials: 0 alone, 9 steered.' },
                { key: 'cabinet', label: 'Cabinet top', caption: '&ldquo;Put the cube on top of the cabinet&rdquo;, near the limit of the arm&rsquo;s reach. Alone, &pi;<sub>0.5</sub> stops at the edge of the board; steered, it reaches the top. Over ten trials: 0 alone, 8 steered.' }
            ]
        }
    ];

    function tryPlay(v) {
        var p = v.play();
        if (p && p.catch) { p.catch(function () {}); }
    }

    function setup(cfg) {
        var root = document.getElementById(cfg.id);
        if (!root) { return; }
        var picker = root.querySelector('.scene-picker');
        var alone = root.querySelector('video.alone');
        var cairn = root.querySelector('video.cairn');
        var vids = [alone, cairn];
        var master = cairn;
        var cap = root.querySelector('.scene-caption');
        var toggle = root.querySelector('.play-toggle');
        var userPaused = false, visible = true, loadId = 0, buttons = [];
        vids.forEach(function (v) { v.muted = true; });

        function shouldPlay() { return !userPaused && visible; }
        function playAll() { vids.forEach(tryPlay); }
        function pauseAll() { vids.forEach(function (v) { v.pause(); }); }

        function setPaused(paused) {
            userPaused = paused;
            if (shouldPlay()) { playAll(); } else { pauseAll(); }
            toggle.textContent = paused ? 'Play' : 'Pause';
            toggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
        }

        function show(scene) {
            var id = ++loadId, ready = 0;
            vids.forEach(function (v) {
                var kind = v === alone ? 'alone' : 'cairn';
                v.pause();
                v.poster = cfg.dir + scene.key + '_' + kind + '.jpg';
                v.src = cfg.dir + scene.key + '_' + kind + '.mp4';
                v.load();
                v.addEventListener('canplay', function onReady() {
                    v.removeEventListener('canplay', onReady);
                    if (id !== loadId) { return; }
                    if (++ready === vids.length) {
                        vids.forEach(function (w) { w.currentTime = 0; });
                        if (shouldPlay()) { playAll(); }
                    }
                });
            });
            cap.innerHTML = scene.caption;
            buttons.forEach(function (b) {
                var on = b.getAttribute('data-scene') === scene.key;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
        }

        buttons = cfg.scenes.map(function (scene) {
            var b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('data-scene', scene.key);
            b.innerHTML = '<img src="' + cfg.dir + scene.key + '_thumb.jpg" alt="">' + scene.label;
            b.addEventListener('click', function () { show(scene); });
            picker.appendChild(b);
            return b;
        });

        // Both clips of a scene have the same length: restart together, the alone clip follows the steered one.
        master.addEventListener('ended', function () {
            vids.forEach(function (v) { v.currentTime = 0; });
            if (shouldPlay()) { playAll(); }
        });
        (function follow() {
            if (!master.paused && !master.seeking && alone.readyState >= 2 && !alone.seeking) {
                if (alone.paused && !alone.ended) { tryPlay(alone); }
                if (Math.abs(alone.currentTime - master.currentTime) > 0.1) { alone.currentTime = master.currentTime; }
            }
            window.requestAnimationFrame(follow);
        })();

        toggle.addEventListener('click', function () { setPaused(!userPaused); });
        vids.forEach(function (v) { v.addEventListener('click', function () { setPaused(!userPaused); }); });

        // Play only while on screen.
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                visible = entries[0].isIntersecting;
                if (shouldPlay()) { playAll(); } else { pauseAll(); }
            }).observe(root.querySelector('.pair-videos'));
        }

        show(cfg.scenes.filter(function (s) { return s.key === cfg.start; })[0]);
    }

    players.forEach(setup);
})();
