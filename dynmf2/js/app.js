(function () {
    // Results: per dataset a scene picker; per scene three clips (ground truth, ours, motions) kept in sync.
    var datasets = {
        iphone: {
            dir: 'img/results/iphone/', wide: false, start: 'teddy',
            scenes: ['apple', 'backpack', 'block', 'creeper', 'handwavy', 'haru-sit', 'mochi-high-five',
                     'paper-windmill', 'pillow', 'spin', 'sriracha-tree', 'teddy']
        },
        nvidia: {
            dir: 'img/results/nvidia/', wide: true, start: 'truck',
            scenes: ['Balloon1', 'Balloon2', 'Jumping', 'Playground', 'Skating', 'Truck', 'Umbrella']
        }
    };
    var kinds = ['gt', 'ours', 'seg'];
    var vids = kinds.map(function (k) { return document.getElementById('vid-' + k); });
    var master = vids[1];
    var box = document.getElementById('scene-videos');
    var picker = document.getElementById('scene-picker');
    var toggle = document.getElementById('play-toggle');
    var dsButtons = Array.prototype.slice.call(document.querySelectorAll('#dataset-picker button'));
    var sceneButtons = [];
    var userPaused = false;
    var loadId = 0;

    function file(name) { return name.toLowerCase(); }

    function playAll() {
        vids.forEach(function (v) {
            var p = v.play();
            if (p && p.catch) { p.catch(function () {}); }
        });
    }

    function setPaused(paused) {
        userPaused = paused;
        if (paused) { vids.forEach(function (v) { v.pause(); }); } else { playAll(); }
        toggle.textContent = paused ? 'Play' : 'Pause';
        toggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
    }

    function showScene(ds, name) {
        var d = datasets[ds], id = ++loadId, ready = 0;
        vids.forEach(function (v, i) {
            v.pause();
            v.poster = d.dir + file(name) + '_' + kinds[i] + '.jpg';
            v.src = d.dir + file(name) + '_' + kinds[i] + '.mp4';
            v.load();
            v.addEventListener('canplay', function onReady() {
                v.removeEventListener('canplay', onReady);
                if (id !== loadId) { return; }
                if (++ready === vids.length && !userPaused) {
                    vids.forEach(function (w) { w.currentTime = 0; });
                    playAll();
                }
            });
        });
        sceneButtons.forEach(function (b) {
            var on = b.getAttribute('data-scene') === name;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    function showDataset(ds) {
        var d = datasets[ds];
        box.classList.toggle('wide', d.wide);
        picker.classList.toggle('wide', d.wide);
        dsButtons.forEach(function (b) {
            var on = b.getAttribute('data-dataset') === ds;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        picker.innerHTML = '';
        sceneButtons = d.scenes.map(function (name) {
            var b = document.createElement('button');
            b.type = 'button';
            b.setAttribute('data-scene', name);
            b.innerHTML = '<img src="' + d.dir + file(name) + '_thumb.jpg" alt="">' + name;
            b.addEventListener('click', function () { showScene(ds, name); });
            picker.appendChild(b);
            return b;
        });
        var start = d.scenes.filter(function (n) { return file(n) === d.start; })[0];
        showScene(ds, start);
    }

    // Scenes differ in aspect (haru-sit is landscape, NVIDIA widths vary): size the boxes from the clip itself.
    master.addEventListener('loadedmetadata', function () {
        if (!master.videoWidth) { return; }
        vids.forEach(function (v) { v.style.aspectRatio = master.videoWidth + ' / ' + master.videoHeight; });
    });

    // All clips of a scene have the same frames and frame rate: restart together, follow the middle clip.
    master.addEventListener('ended', function () {
        vids.forEach(function (v) { v.currentTime = 0; });
        if (!userPaused) { playAll(); }
    });
    (function follow() {
        if (!master.paused && !master.seeking) {
            vids.forEach(function (v) {
                if (v === master || v.seeking || v.readyState < 2) { return; }
                if (v.paused && !v.ended) { var p = v.play(); if (p && p.catch) { p.catch(function () {}); } }
                if (Math.abs(v.currentTime - master.currentTime) > 0.08) { v.currentTime = master.currentTime; }
            });
        }
        window.requestAnimationFrame(follow);
    })();

    toggle.addEventListener('click', function () { setPaused(!userPaused); });
    vids.forEach(function (v) { v.addEventListener('click', function () { setPaused(!userPaused); }); });
    dsButtons.forEach(function (b) {
        b.addEventListener('click', function () { showDataset(b.getAttribute('data-dataset')); });
    });

    showDataset('iphone');
})();
