(function () {
    var scenes = ['apple', 'backpack', 'block', 'creeper', 'handwavy', 'haru-sit', 'mochi-high-five',
                  'paper-windmill', 'pillow', 'spin', 'sriracha-tree', 'teddy'];
    var picker = document.getElementById('scene-picker');
    var kinds = ['train', 'orbit', 'seg'];
    var buttons = [];

    function show(name) {
        kinds.forEach(function (k) {
            var v = document.getElementById('vid-' + k);
            v.poster = 'img/results/' + name + '_' + k + '.jpg';
            v.src = 'img/results/' + name + '_' + k + '.mp4';
            var p = v.play();
            if (p && p.catch) { p.catch(function () {}); }
        });
        buttons.forEach(function (b) {
            var on = b.getAttribute('data-scene') === name;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    scenes.forEach(function (name) {
        var b = document.createElement('button');
        b.type = 'button';
        b.setAttribute('data-scene', name);
        b.innerHTML = '<img src="img/results/' + name + '_train.jpg" alt="">' + name;
        b.addEventListener('click', function () { show(name); });
        picker.appendChild(b);
        buttons.push(b);
    });

    show('teddy');
})();
