(() => {
    'use strict';
    const script = document.currentScript;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const random = (low, high) => low + Math.random() * (high - low);
    let artwork;

    // Every flake is drawn once here, then stamped. Pale blue shading keeps white snow visible on cream pages.
    function sprites() {
        if (artwork) return artwork;
        const stamp = (size, paint) => {
            const sheet = document.createElement('canvas');
            sheet.width = sheet.height = size;
            const ink = sheet.getContext('2d');
            ink.translate(size / 2, size / 2);
            paint(ink, size / 2);
            return sheet;
        };
        // Lit from the top left, shaded towards the bottom right, with a soft edge.
        const ball = (size, stops, edge) => stamp(size, (ink, radius) => {
            const light = ink.createRadialGradient(-radius * .3, -radius * .35, 0, 0, 0, radius);
            stops.forEach(([at, colour]) => light.addColorStop(at, colour));
            ink.fillStyle = light;
            ink.fillRect(-radius, -radius, size, size);
            const fade = ink.createRadialGradient(0, 0, radius * edge, 0, 0, radius);
            fade.addColorStop(0, '#000');
            fade.addColorStop(1, 'transparent');
            ink.globalCompositeOperation = 'destination-in';
            ink.fillStyle = fade;
            ink.fillRect(-radius, -radius, size, size);
        });
        const soft = ball(32, [[0, '#FFFFFF'], [.45, '#F6FAFE'], [1, '#B9CBDD']], .35);
        const near = ball(96, [[0, '#FFFFFF'], [.6, '#F1F6FB'], [1, '#D3DFEB']], .1);
        // Six matching arms; each design branches differently. Few, sturdy lines stay clean when small.
        const crystal = branches => stamp(56, (ink, radius) => {
            const arm = radius * .8;
            ink.lineCap = ink.lineJoin = 'round';
            const trace = () => {
                for (let side = 0; side < 6; side++) {
                    ink.save();
                    ink.rotate(side * Math.PI / 3);
                    ink.beginPath();
                    ink.moveTo(0, 0);
                    ink.lineTo(arm, 0);
                    for (const [at, length] of branches) {
                        ink.moveTo((at + length * .5) * arm, -length * .866 * arm);
                        ink.lineTo(at * arm, 0);
                        ink.lineTo((at + length * .5) * arm, length * .866 * arm);
                    }
                    ink.stroke();
                    ink.restore();
                }
            };
            ink.shadowColor = 'rgba(84,112,146,.55)';
            ink.shadowBlur = 4;
            ink.strokeStyle = '#C3D3E3';
            ink.lineWidth = 5;
            trace();
            ink.shadowColor = 'transparent';
            ink.strokeStyle = '#FFFFFF';
            ink.lineWidth = 3.2;
            trace();
        });
        artwork = {
            soft, near,
            crystals: [
                crystal([[.55, .36]]),
                crystal([[.36, .3], [.68, .26]]),
                crystal([[.62, .3]])
            ]
        };
        return artwork;
    }

    // Snow settles on these, on the homepage only. Phones show one feature card at a time.
    const isHomepage = () => Boolean(document.querySelector('.hero-image'));
    const phone = window.matchMedia('(max-width: 820px)');
    const surfaces = () => `.hero-image img, .login-btn, ${phone.matches ? '.feature-item.card-active' : '.features-container'}`;
    // The top edge of the bookshelf picture, left to right, as a share of its height.
    const shelfEdge = [.017, .006, ...Array(20).fill(.001), .025, .051, .078, .106, .134, .161, .188, .214, .242, .27, .297];

    // Christmas lights along the bookshelf while the homepage bulb is switched off.
    function createLights() {
        // Where the wire is pinned, as shares of the shelf's width and height.
        const pins = [[.004, .018], [.14, .02], [.28, .02], [.42, .02], [.56, .02], [.69, .024], [.79, .121], [.893, .211], [.99, .3]];
        const colours = [
            { glass: '#FFC76E', core: '#FFF3D2', glow: '255,190,96' },
            { glass: '#D8392F', core: '#FFC2AE', glow: '255,86,60' },
            { glass: '#FFC76E', core: '#FFF3D2', glow: '255,190,96' },
            { glass: '#2F9A62', core: '#C9F5D6', glow: '88,214,140' }
        ];
        const strand = [];
        for (let i = 0; i + 1 < pins.length; i++) for (const at of [.2, .5, .8]) strand.push({ span: i, at });
        // A loose end hangs down the left side.
        const tail = [.1, .21, .32, .43, .54].map(at => ({ tail: at }));
        const bulbs = [...tail.reverse(), ...strand].map((bulb, i) => ({
            ...bulb, colour: i % 4, phase: random(0, 6.28), pace: random(.5, 1.2), wink: random(0, 40)
        }));
        let art, wire = 0, since = 0;

        function paint() {
            art = colours.map(({ glass, core, glow }) => {
                const lamp = document.createElement('canvas'), halo = document.createElement('canvas');
                lamp.width = 48; lamp.height = 72; halo.width = halo.height = 192;
                let ink = lamp.getContext('2d');
                ink.fillStyle = '#2E3A2B';
                ink.beginPath(); ink.roundRect(17, 2, 14, 15, 3); ink.fill();
                const body = ink.createRadialGradient(20, 32, 1, 24, 38, 26);
                body.addColorStop(0, core); body.addColorStop(.42, glass); body.addColorStop(1, glass);
                ink.fillStyle = body;
                ink.beginPath(); ink.moveTo(17, 16);
                ink.bezierCurveTo(6, 27, 9, 48, 24, 66); ink.bezierCurveTo(39, 48, 42, 27, 31, 16);
                ink.closePath(); ink.fill();
                ink.fillStyle = 'rgba(255,255,255,.55)';
                ink.beginPath(); ink.ellipse(17, 31, 2.6, 7.5, .22, 0, 6.3); ink.fill();
                ink = halo.getContext('2d');
                const light = ink.createRadialGradient(96, 96, 0, 96, 96, 96);
                light.addColorStop(0, `rgba(${glow},.62)`); light.addColorStop(.12, `rgba(${glow},.34)`);
                light.addColorStop(.4, `rgba(${glow},.10)`); light.addColorStop(1, `rgba(${glow},0)`);
                ink.fillStyle = light; ink.fillRect(0, 0, 192, 192);
                return { lamp, halo };
            });
        }

        return function draw(context, box, now, elapsed, dark, visible) {
            wire = Math.max(0, Math.min(1, wire + (dark ? elapsed * 1.8 : -elapsed * 2.6)));
            since = dark ? since + elapsed : 0;
            if (!wire || !visible || !box) return;
            if (!art) paint();
            const { left, top, width, height } = box, size = width / 605;
            const sway = i => Math.sin(now * .9 + i * 1.7) * 1.5 * size;
            const spot = (i, t) => {
                const [ax, ay] = pins[i], [bx, by] = pins[i + 1], hang = 4 * t * (1 - t);
                return [left + (ax + (bx - ax) * t) * width + sway(i) * hang,
                    top + (ay + (by - ay) * t + .05 * hang) * height];
            };
            const loose = t => [left + pins[0][0] * width - 3 * size + Math.sin(t * 9) * 2.6 * size + sway(3) * t * 2.4,
                top + (pins[0][1] + t) * height];
            context.save();
            context.globalAlpha = wire * visible;
            context.beginPath();
            context.moveTo(...loose(.57));
            for (let t = .54; t >= 0; t -= .03) context.lineTo(...loose(t));
            for (let i = 0; i + 1 < pins.length; i++) for (let t = 0; t <= 1; t += .1) context.lineTo(...spot(i, t));
            context.lineJoin = 'round';
            context.strokeStyle = 'rgba(10,12,8,.5)'; context.lineWidth = 2.6 * size; context.stroke();
            context.strokeStyle = '#3B4A34'; context.lineWidth = 1.3 * size; context.stroke();

            const placed = bulbs.map((bulb, i) => {
                const [x, y] = bulb.tail ? loose(bulb.tail) : spot(bulb.span, bulb.at);
                // One after another, each with a small flicker as it catches.
                const age = since - .55 - i * .045;
                let on = Math.max(0, Math.min(1, age / .16));
                if (age > .1 && age < .22) on *= .45;
                const calm = .86 + .14 * Math.sin(now * bulb.pace + bulb.phase);
                const wink = 1 - .5 * Math.max(0, Math.sin(now * .35 + bulb.wink)) ** 60;
                return { ...bulb, x, y, on: dark ? on * calm * wink : 0, tilt: bulb.tail ? (i % 2 ? .5 : -.5) : (bulb.at - .5) * -.5 };
            });
            // Light first, so it falls on the books and the wall behind the glass.
            context.globalCompositeOperation = 'lighter';
            const warmth = placed.reduce((sum, bulb) => sum + bulb.on, 0) / placed.length;
            if (warmth) {
                // Together they warm the whole top of the shelf.
                context.globalAlpha = wire * visible * warmth * .5;
                context.drawImage(art[0].halo, left - width * .28, top - height * .42, width * 1.5, height * 1.15);
            }
            for (const bulb of placed) {
                if (!bulb.on) continue;
                const wide = 156 * size;
                context.globalAlpha = wire * visible * bulb.on * .95;
                context.drawImage(art[bulb.colour].halo, bulb.x - wide / 2, bulb.y + 7 * size - wide / 2, wide, wide);
            }
            context.globalCompositeOperation = 'source-over';
            for (const bulb of placed) {
                context.save();
                context.translate(bulb.x, bulb.y);
                context.rotate(bulb.tilt);
                const w = 9.4 * size, h = 14.1 * size;
                context.globalAlpha = wire * visible;
                context.drawImage(art[bulb.colour].lamp, -w / 2, -1.6 * size, w, h);
                // Unlit glass stays dark until its turn.
                if (bulb.on < .95) {
                    context.globalAlpha = wire * visible * (1 - bulb.on) * .62;
                    context.fillStyle = '#1B140E';
                    context.beginPath();
                    context.ellipse(0, 6.4 * size, 3.7 * size, 6 * size, 0, 0, 6.3);
                    context.fill();
                }
                context.restore();
            }
            context.restore();
        };
    }

    // Move the mouse along the snow on the big card to roll a snowball. Roll one into another and it climbs on top.
    function createSnowballs(burst) {
        const packed = .8, smallest = 8, most = 7;
        let balls = [], held = null, pointer = null, art;

        const limit = (value, low, high) => Math.max(low, Math.min(high, value));
        const largest = () => limit(innerHeight * .034, 20, 32);
        const column = (ledge, x) => limit(Math.round(x / ledge.gap), 0, ledge.heights.length - 1);
        const ground = (ledge, x) => ledge.edge[column(ledge, x)] - Math.min(2, ledge.heights[column(ledge, x)]);
        const stackOf = ball => balls.filter(other => other.base === ball).sort((a, b) => a.level - b.level);

        function paint() {
            const sheet = draw => {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 128;
                const ink = canvas.getContext('2d');
                ink.beginPath(); ink.arc(64, 64, 62, 0, 6.3); ink.clip();
                draw(ink);
                return canvas;
            };
            const shade = sheet(ink => {
                const light = ink.createRadialGradient(44, 36, 6, 64, 64, 66);
                light.addColorStop(0, '#FFFFFF'); light.addColorStop(.5, '#F6FAFD');
                light.addColorStop(.82, '#D8E5F0'); light.addColorStop(1, '#B3C8DC');
                ink.fillStyle = light; ink.fillRect(0, 0, 128, 128);
            });
            // Uneven snow, so you can see the ball turning.
            const marks = sheet(ink => {
                for (const [x, y, w, h, turn] of [[40, 34, 15, 6, .5], [86, 44, 11, 5, -.7], [62, 72, 17, 6, .2], [34, 84, 10, 5, -.4], [90, 90, 14, 5, .8], [64, 108, 9, 4, 0]]) {
                    ink.fillStyle = 'rgba(126,154,184,.17)';
                    ink.beginPath(); ink.ellipse(x, y + 2, w, h, turn, 0, 6.3); ink.fill();
                    ink.fillStyle = 'rgba(255,255,255,.5)';
                    ink.beginPath(); ink.ellipse(x, y - 1.5, w * .85, h * .6, turn, 0, 6.3); ink.fill();
                }
            });
            art = { shade, marks };
        }

        function pop(ball, ledge) {
            burst(ledge.box.left + ball.x, ledge.box.top + ball.y, ball.r);
            balls = balls.filter(other => other !== ball);
            if (held === ball) held = null;
        }

        function letGo(ledge) {
            const ball = held;
            held = null;
            if (ball && ball.r < smallest) pop(ball, ledge);
        }

        function move(event, ledge, last) {
            const x = event.clientX - ledge.box.left, y = event.clientY - ledge.box.top;
            pointer = { x, y };
            if (held) {
                if (y < -120 || y > 140 || x < -60 || x > ledge.box.width + 60) letGo(ledge);
                return;
            }
            if (x < 0 || x > ledge.box.width) return;
            // Pick up a ball that is standing on its own.
            const loose = balls.find(ball => !ball.base && !ball.climb && !stackOf(ball).length && Math.hypot(ball.x - x, ball.y - y) < ball.r + 8);
            if (loose) { held = loose; return; }
            const i = column(ledge, x), top = ledge.edge[i] - ledge.heights[i];
            const sideways = last && Math.abs(event.clientX - last.x) >= Math.abs(event.clientY - last.y) * .6;
            if (!sideways || y < top - 14 || y > ledge.edge[i] + 14 || ledge.heights[i] < 1.5 || balls.length >= most) return;
            held = { x, y: top, r: 2, area: 10, angle: random(0, 6), base: null, level: 0, face: 0, blink: random(0, 4) };
            balls.push(held);
        }

        function press(event, ledge) {
            const x = event.clientX - ledge.box.left, y = event.clientY - ledge.box.top;
            const hit = balls.filter(ball => Math.hypot(ball.x - x, ball.y - y) < ball.r + 2).pop();
            if (!hit) return;
            const root = hit.base || hit;
            // Clicking a snowball knocks it apart, along with anything on top of it.
            for (const ball of [root, ...stackOf(root)]) if (ball.level >= hit.level) pop(ball, ledge);
        }

        function gather(ball, ledge) {
            const { heights, gap } = ledge, reach = Math.max(6, ball.r * .62);
            for (let i = column(ledge, ball.x - reach); i <= column(ledge, ball.x + reach); i++) {
                const taken = Math.max(0, heights[i] - .4);
                if (!taken) continue;
                heights[i] -= taken;
                ball.area += taken * gap;
                ledge.path = null;
            }
            ball.area = Math.min(ball.area, Math.PI * largest() ** 2 / packed);
        }

        function step(ledge, elapsed) {
            const { width } = ledge.box;
            for (const ball of balls) {
                const goal = Math.sqrt(ball.area * packed / Math.PI);
                ball.r += (goal - ball.r) * Math.min(1, elapsed * 14);
                if (ball.climb) {
                    // Roll up and over onto the ball below.
                    const { from, under } = ball.climb;
                    ball.climb.t = Math.min(1, ball.climb.t + elapsed / .55);
                    const t = ball.climb.t, ease = t * t * (3 - 2 * t), side = Math.sign(from.x - under.x) || 1;
                    const reach = (under.r + ball.r) * (1 - .14 * ease), start = Math.atan2(from.y - under.y, Math.abs(from.x - under.x));
                    const angle = start + (-Math.PI / 2 - start) * ease;
                    ball.x = under.x + side * Math.cos(angle) * reach;
                    ball.y = under.y + Math.sin(angle) * reach;
                    ball.angle -= side * elapsed * 5;
                    if (t === 1) ball.climb = null;
                    continue;
                }
                if (ball.base) {
                    const below = [ball.base, ...stackOf(ball.base)][ball.level - 1];
                    ball.x = below.x; ball.y = below.y - (below.r + ball.r) * .86;
                    continue;
                }
                if (ball === held && pointer) {
                    const speed = limit((pointer.x - ball.x) * 11, -620, 620), pad = ledge.radius * .55 + ball.r * .4;
                    let x = limit(ball.x + speed * elapsed, pad, width - pad);
                    const other = balls.find(next => next !== ball && !next.base && Math.abs(next.x - x) < (next.r + ball.r) * .92 &&
                        Math.abs(next.x - x) < Math.abs(next.x - ball.x) + .01);
                    if (other) {
                        const pile = stackOf(other), under = pile.at(-1) || other;
                        if (pile.length < 2 && ball.r >= smallest && !under.climb) {
                            // Each ball is a little smaller than the one it sits on.
                            ball.area = Math.min(ball.area, Math.PI * (under.r * .84) ** 2 / packed);
                            ball.base = other; ball.level = pile.length + 1;
                            ball.climb = { t: 0, under, from: { x: ball.x, y: ball.y } };
                            held = null;
                            continue;
                        }
                        x = ball.x;
                    }
                    ball.angle += (x - ball.x) / Math.max(4, ball.r);
                    ball.x = x;
                    gather(ball, ledge);
                } else ball.x = limit(ball.x, ball.r * .6, width - ball.r * .6);
                ball.y = ground(ledge, ball.x) - ball.r * .95;
            }
        }

        // The top ball of a stack is the head. Drawn in shares of its radius, upright however the ball rolled.
        function drawFace(ink, ball, alpha) {
            const ease = ball.face * ball.face * (3 - 2 * ball.face), blink = (performance.now() / 1000 + ball.blink) % 4.6;
            const open = blink < .16 ? Math.max(.12, Math.abs(blink - .08) / .08) : 1;
            ink.save();
            ink.translate(ball.x, ball.y + ball.r * .04);
            ink.scale(ball.r * (.9 + .1 * ease), ball.r * (.9 + .1 * ease));
            ink.globalAlpha = alpha * ease;
            // The face turns a little and the eyes lead it.
            const { x: lookX, y: lookY } = ball.look;
            ink.translate(lookX * .09, lookY * .05);
            for (const side of [-1, 1]) {
                const cheek = ink.createRadialGradient(side * .53, .2, 0, side * .53, .2, .2);
                cheek.addColorStop(0, 'rgba(236,142,128,.42)'); cheek.addColorStop(1, 'rgba(236,142,128,0)');
                ink.fillStyle = cheek;
                ink.fillRect(side * .53 - .2, 0, .4, .4);
                ink.save();
                ink.translate(side * .31 + lookX * .1, -.13 + lookY * .08);
                ink.scale(1, open);
                ink.fillStyle = '#26221F';
                ink.beginPath(); ink.ellipse(0, 0, .105, .135, 0, 0, 6.3); ink.fill();
                ink.fillStyle = 'rgba(255,255,255,.92)';
                ink.beginPath(); ink.arc(-.022 + lookX * .045, -.035 + lookY * .055, .038, 0, 6.3); ink.fill();
                ink.restore();
            }
            ink.strokeStyle = '#3A322D'; ink.lineWidth = .06; ink.lineCap = 'round';
            ink.beginPath(); ink.moveTo(-.2, .34); ink.quadraticCurveTo(0, .53, .2, .34); ink.stroke();
            // A short carrot, turned a little to one side.
            ink.fillStyle = 'rgba(96,120,148,.22)';
            ink.beginPath(); ink.ellipse(.13, .17, .2, .045, .12, 0, 6.3); ink.fill();
            const carrot = ink.createLinearGradient(0, -.02, 0, .17);
            carrot.addColorStop(0, '#F5A25C'); carrot.addColorStop(1, '#D96F2B');
            ink.fillStyle = carrot;
            ink.beginPath(); ink.moveTo(-.02, -.02);
            ink.quadraticCurveTo(.2, .01, .37, .1); ink.quadraticCurveTo(.39, .125, .35, .13);
            ink.quadraticCurveTo(.14, .17, -.02, .16); ink.quadraticCurveTo(-.11, .07, -.02, -.02);
            ink.fill();
            ink.restore();
        }

        // Twig arms, drawn behind the ball under the head and in shares of that ball's radius.
        function drawArms(ink, head, alpha, night) {
            const body = [head.base, ...stackOf(head.base)][head.level - 1];
            if (!body) return;
            const ease = head.face * head.face * (3 - 2 * head.face), now = performance.now() / 1000 + head.blink;
            const bark = night > .5 ? '#33261E' : '#5A4030', light = night > .5 ? '#4A3A2F' : '#94704F';
            for (const side of [-1, 1]) {
                ink.save();
                ink.translate(body.x + side * body.r * .8, body.y - body.r * .22);
                ink.scale(side * body.r * ease, body.r * ease);
                ink.rotate((side < 0 ? -.62 : -.36) + Math.sin(now * .9 + side) * .03);
                ink.globalAlpha = alpha;
                ink.fillStyle = ink.strokeStyle = bark;
                ink.lineCap = 'round';
                // Thick at the shoulder and thin at the tip, with a small bend.
                ink.beginPath(); ink.moveTo(0, -.055);
                ink.quadraticCurveTo(.4, -.1, .6, -.03); ink.lineTo(.98, -.1); ink.lineTo(.985, -.075);
                ink.lineTo(.6, .035); ink.quadraticCurveTo(.4, -.005, 0, .055); ink.fill();
                ink.lineWidth = .042;
                ink.beginPath(); ink.moveTo(.66, -.02); ink.quadraticCurveTo(.76, -.15, .84, -.27); ink.stroke();
                ink.lineWidth = .036;
                ink.beginPath(); ink.moveTo(.72, -.03); ink.quadraticCurveTo(.83, .04, .93, .1); ink.stroke();
                ink.strokeStyle = light; ink.lineWidth = .02;
                ink.beginPath(); ink.moveTo(.2, -.05); ink.quadraticCurveTo(.42, -.075, .6, -.018); ink.stroke();
                ink.restore();
            }
        }

        // A nearby cursor catches the snowman's eye.
        function watch(ball, elapsed) {
            const look = ball.look ||= { x: 0, y: 0 };
            let x = 0, y = 0;
            if (pointer) {
                const dx = pointer.x - ball.x, dy = pointer.y - ball.y, far = Math.hypot(dx, dy);
                const care = limit((300 - far) / 80, 0, 1) * Math.min(1, far / (ball.r * 1.6)) / (far || 1);
                x = dx * care; y = dy * care;
            }
            const follow = Math.min(1, elapsed * 9);
            look.x += (x - look.x) * follow;
            look.y += (y - look.y) * follow;
        }

        // A knitted scarf where the head meets the ball below, in the same shares of the head's radius.
        function drawScarf(ink, ball, alpha, night) {
            const ease = ball.face * ball.face * (3 - 2 * ball.face), now = performance.now() / 1000 + ball.blink;
            const across = ink.createLinearGradient(-.8, 0, .8, 0);
            across.addColorStop(0, '#8E1420'); across.addColorStop(.32, '#C92A35');
            across.addColorStop(.62, '#B01E2A'); across.addColorStop(1, '#6F0E18');
            const cloth = (path, fill, ribs) => {
                ink.fillStyle = fill; ink.fill(path);
                ink.save();
                ink.clip(path);
                ink.lineWidth = .028;
                ribs();
                ink.restore();
                if (night) { ink.fillStyle = `rgba(40,31,27,${.5 * night})`; ink.fill(path); }
            };
            const line = (colour, ...points) => {
                ink.strokeStyle = colour;
                ink.beginPath(); ink.moveTo(points[0], points[1]); ink.quadraticCurveTo(...points.slice(2)); ink.stroke();
            };
            const tail = (length, lean, sway) => {
                ink.save();
                ink.translate(-.34, .98);
                ink.rotate(lean + Math.sin(now * 1.1 + sway) * .035);
                const drop = length * (.55 + .45 * ease), path = new Path2D();
                path.moveTo(-.1, 0); path.quadraticCurveTo(-.15, drop * .5, -.16, drop);
                path.lineTo(.16, drop); path.quadraticCurveTo(.14, drop * .5, .1, 0); path.closePath();
                ink.fillStyle = 'rgba(52,66,92,.16)';
                ink.save(); ink.translate(.05, .045); ink.fill(path); ink.restore();
                // The fringe hangs below the end.
                ink.lineWidth = .036; ink.lineCap = 'round';
                for (let i = 0; i < 6; i++) {
                    const x = -.135 + i * .054;
                    line(night > .5 ? '#5E1A20' : '#A01B27', x, drop - .01, x + .006, drop + .05, x * 1.12, drop + .115);
                }
                const down = ink.createLinearGradient(0, 0, 0, drop);
                down.addColorStop(0, '#7C101B'); down.addColorStop(.28, '#BE2530'); down.addColorStop(1, '#A51B27');
                cloth(path, down, () => {
                    for (const x of [-.085, -.028, .028, .085]) line('rgba(84,8,17,.4)', x * .75, 0, x, drop * .5, x * 1.15, drop);
                    ink.lineWidth = .05;
                    for (const y of [.74, .87]) line('rgba(255,238,224,.82)', -.2, drop * y, 0, drop * y + .02, .2, drop * y);
                });
                ink.restore();
            };
            ink.save();
            ink.translate(ball.x, ball.y);
            ink.scale(ball.r, ball.r);
            ink.globalAlpha = alpha * ease;
            tail(.62, -.2, 1.4);
            tail(.8, .1, 0);
            const band = new Path2D();
            band.moveTo(-.77, .6); band.quadraticCurveTo(0, .98, .77, .6);
            band.bezierCurveTo(.9, .68, .9, .86, .8, .92); band.quadraticCurveTo(0, 1.32, -.8, .92);
            band.bezierCurveTo(-.9, .86, -.9, .68, -.77, .6);
            ink.fillStyle = 'rgba(52,66,92,.17)';
            ink.save(); ink.translate(.015, .06); ink.fill(band); ink.restore();
            cloth(band, across, () => {
                for (let i = -11; i <= 11; i++) {
                    const x = i * .078, y = .79 - x * x * .3;
                    line('rgba(84,8,17,.3)', x - .02, y - .22, x + .03, y, x - .02, y + .34);
                }
                // One fold, with light along its upper lip.
                ink.lineWidth = .05; line('rgba(74,6,14,.5)', -.9, .77, 0, 1.17, .9, .77);
                ink.lineWidth = .035; line('rgba(255,150,140,.34)', -.84, .67, 0, 1.05, .84, .67);
            });
            const knot = new Path2D();
            knot.moveTo(-.5, .82); knot.bezierCurveTo(-.42, .74, -.24, .78, -.19, .87);
            knot.bezierCurveTo(-.15, .99, -.2, 1.1, -.29, 1.13); knot.bezierCurveTo(-.41, 1.16, -.52, 1.08, -.53, .98);
            knot.bezierCurveTo(-.54, .91, -.54, .87, -.5, .82);
            const round = ink.createRadialGradient(-.4, .87, .02, -.35, .96, .26);
            round.addColorStop(0, '#DE434B'); round.addColorStop(.55, '#BA2430'); round.addColorStop(1, '#7C101B');
            cloth(knot, round, () => {
                for (const x of [-.45, -.37, -.29]) line('rgba(84,8,17,.36)', x, .76, x + .05, .95, x, 1.16);
            });
            ink.restore();
        }

        function draw(context, ledge, elapsed, alpha, night) {
            if (!balls.length) return;
            if (!art) paint();
            step(ledge, elapsed);
            context.save();
            context.translate(ledge.box.left, ledge.box.top);
            for (const ball of balls) if (ball.face && ball.base) drawArms(context, ball, alpha, night);
            for (const ball of [...balls].sort((a, b) => a.level - b.level)) {
                const { x, y, r } = ball;
                if (!ball.level) {
                    context.globalAlpha = alpha * .2;
                    context.fillStyle = '#3D4C60';
                    context.beginPath(); context.ellipse(x, ground(ledge, x) + 1, r * .9, Math.max(1.5, r * .13), 0, 0, 6.3); context.fill();
                }
                context.globalAlpha = alpha;
                context.drawImage(art.shade, x - r, y - r, r * 2, r * 2);
                context.save();
                context.translate(x, y);
                context.rotate(ball.angle);
                context.globalAlpha = alpha * (1 - (ball.face || 0)); // A smooth head, so the marks never read as eyebrows.
                context.drawImage(art.marks, -r, -r, r * 2, r * 2);
                context.restore();
                const head = ball.level && !ball.climb && stackOf(ball.base).at(-1) === ball;
                ball.face = limit((ball.face || 0) + (head ? elapsed / .45 : -elapsed / .2), 0, 1);
                watch(ball, elapsed);
                if (ball.face) drawFace(context, ball, alpha);
                context.beginPath(); context.arc(x, y, r * .97, 0, 6.3);
                if (night) { context.globalAlpha = alpha * night; context.fillStyle = 'rgba(40,31,27,.56)'; context.fill(); }
                context.globalAlpha = alpha;
                context.strokeStyle = 'rgba(120,148,178,.4)'; context.lineWidth = .8; context.stroke();
                if (ball.face) drawScarf(context, ball, alpha, night);
            }
            context.restore();
        }

        function clear(ledge) { for (const ball of [...balls]) pop(ball, ledge); }

        return { move, press, draw, clear };
    }

    function createPiles() {
        const spacing = 4; // Roughly how many pixels apart heights are measured.
        const ledges = new Map();
        let crumbs = [], checked = -Infinity, last = null, night = 0;
        const hero = document.querySelector('.hero'), lights = createLights();
        const rollable = window.matchMedia('(min-width: 821px) and (hover: hover) and (pointer: fine)');
        const snowballs = createSnowballs((x, y, r) => {
            for (let n = Math.min(26, 4 + r); n > 0 && crumbs.length < 150; n--) {
                const angle = random(0, 6.28), far = r * Math.sqrt(Math.random());
                crumbs.push({ x: x + Math.cos(angle) * far, y: y + Math.sin(angle) * far, size: random(3, 8),
                    vx: Math.cos(angle) * random(20, 110), vy: Math.sin(angle) * 60 - random(20, 90), life: 1 });
            }
        });
        const card = () => rollable.matches ? ledges.get(document.querySelector('.features-container')) : null;

        function measure(element, ledge) {
            const box = element.getBoundingClientRect();
            if (box.width < 40) return false; // Hidden or removed since the last look.
            ledge.box = box;
            const count = Math.max(2, Math.ceil(box.width / spacing) + 1);
            if (ledge.heights?.length === count && ledge.tall === box.height) return true;
            const before = ledge.heights;
            const shelf = element.matches('.hero-image img');
            const radius = shelf ? 0 : Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, box.height / 2);
            const most = shelf ? Math.min(17, 5 + box.width * .025) : Math.min(15, Math.max(5, box.width * .032));
            ledge.tall = box.height;
            ledge.gap = box.width / (count - 1);
            ledge.radius = radius;
            ledge.heights = new Float32Array(count);
            ledge.edge = new Float32Array(count);
            ledge.limit = new Float32Array(count);
            for (let i = 0; i < count; i++) {
                const along = i / (count - 1), x = along * box.width, end = Math.min(x, shelf ? Infinity : box.width - x);
                if (shelf) {
                    const at = along * (shelfEdge.length - 1), left = Math.floor(at);
                    const right = Math.min(left + 1, shelfEdge.length - 1);
                    ledge.edge[i] = (shelfEdge[left] + (shelfEdge[right] - shelfEdge[left]) * (at - left)) * box.height;
                } else if (end < radius) {
                    ledge.edge[i] = radius - Math.sqrt(radius * radius - (radius - end) ** 2);
                }
                // Heaps thin out towards the ends, hold less on a slope, and are never perfectly level.
                const taper = Math.min(1, end / Math.min(34, box.width * .3));
                const slope = shelf && along > .67 ? .5 : 1;
                const uneven = .78 + .13 * Math.sin(x * .021 + box.width) + .09 * Math.sin(x * .057 + box.height);
                ledge.limit[i] = most * taper * (2 - taper) * slope * uneven;
                if (before) ledge.heights[i] = Math.min(ledge.limit[i], before[Math.round(along * (before.length - 1))]);
            }
            ledge.path = null;
            return true;
        }

        // How solid a surface looks: 0 when it is covered, faded out or scrolled away.
        function inView(element, box) {
            if (box.width < 40 || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) return 0;
            const owner = element.closest('.hero-image') ? element.closest('.hero') : element;
            const y = box.top + Math.min(8, box.height / 2);
            if (![.2, .5, .8].some(at => owner.contains(document.elementFromPoint(box.left + box.width * at, y)))) return 0;
            let opacity = 1;
            for (let node = element; node && node !== document.body; node = node.parentElement) {
                opacity *= Number(getComputedStyle(node).opacity);
            }
            return opacity > .2 ? opacity : 0;
        }

        // Everything on a surface drops at once.
        function shed(ledge) {
            if (!ledge.heights || !ledge.shown) return;
            const { heights, edge, box, gap } = ledge;
            for (let i = 0; i < heights.length; i += 3) {
                if (heights[i] > 1 && crumbs.length < 130) crumbs.push({
                    x: box.left + i * gap + random(-5, 5), y: box.top + edge[i] - heights[i] * Math.random(),
                    size: random(3, 7), vx: random(-26, 26), vy: random(-45, 5), life: 1
                });
            }
            heights.fill(0);
            ledge.path = null;
        }

        // A card that is swiped or turned loses its snow.
        function shake() {
            for (const [element, ledge] of ledges) if (element.matches('.feature-item')) shed(ledge);
        }

        function look() {
            const found = new Set(document.querySelectorAll(surfaces()));
            for (const [element, ledge] of ledges) {
                if (found.has(element)) continue;
                shed(ledge);
                ledges.delete(element);
            }
            for (const element of found) {
                let ledge = ledges.get(element);
                if (!ledge) {
                    let frame = element.parentElement;
                    while (frame && frame !== document.body && getComputedStyle(frame).overflowX === 'visible') frame = frame.parentElement;
                    ledges.set(element, ledge = { shown: 0, solid: 1, tint: 1, frame: frame === document.body ? null : frame });
                }
                const solid = inView(element, element.getBoundingClientRect());
                ledge.visible = solid > 0;
                if (solid) ledge.solid = solid;
            }
        }

        function add(ledge, x, amount, spread) {
            const { heights, limit, gap } = ledge, middle = x / gap, reach = Math.ceil(spread * 2.5 / gap);
            for (let i = Math.max(0, Math.floor(middle - reach)); i <= Math.min(heights.length - 1, middle + reach); i++) {
                const room = limit[i] > 0 ? Math.max(0, 1 - heights[i] / limit[i]) : 0;
                heights[i] += amount * Math.exp(-(((i - middle) * gap / spread) ** 2)) * Math.min(1, room * 1.6);
            }
            // Steep sides slide down.
            for (let pass = 0; pass < 2; pass++) {
                for (let i = 1; i < heights.length; i++) {
                    const step = heights[i] - heights[i - 1], extra = Math.abs(step) - 1.9;
                    if (extra > 0) { heights[i] -= Math.sign(step) * extra / 2; heights[i - 1] += Math.sign(step) * extra / 2; }
                }
            }
            ledge.path = null;
        }

        function land(x, before, after, flake) {
            for (const ledge of ledges.values()) {
                if (!ledge.visible || !ledge.heights || x < ledge.box.left || x > ledge.box.right) continue;
                const i = Math.round((x - ledge.box.left) / ledge.gap);
                const top = ledge.box.top + ledge.edge[i] - ledge.heights[i];
                if (before > top || after < top) continue;
                add(ledge, x - ledge.box.left, 1.5 + flake.depth * 1.6, 7 + flake.size * .6);
                return true;
            }
            return false;
        }

        // The mouse or a finger sweeps snow away.
        function sweep(event) {
            const { clientX: x, clientY: y } = event, touch = event.pointerType !== 'mouse';
            const rolling = touch ? null : card();
            if (rolling?.visible && rolling.heights) snowballs.move(event, rolling, last);
            const reach = touch ? 8 : 5, above = touch ? 18 : 8, below = touch ? 16 : 9;
            const push = last ? Math.max(-14, Math.min(14, x - last.x)) : 0;
            last = { x, y };
            for (const ledge of ledges.values()) {
                if (ledge === rolling) continue; // The card's snow rolls instead.
                if (!ledge.visible || !ledge.heights || x < ledge.box.left - 12 || x > ledge.box.right + 12) continue;
                const { heights, edge, box, gap } = ledge, middle = Math.round((x - box.left) / gap);
                const near = Math.max(0, Math.min(heights.length - 1, middle)), base = box.top + edge[near];
                if (y < base - heights[near] - above || y > base + below) continue;
                let loose = 0;
                for (let i = Math.max(0, middle - reach); i <= Math.min(heights.length - 1, middle + reach); i++) {
                    const taken = heights[i] * (1 - Math.abs(i - middle) / (reach + 1)) * .75;
                    heights[i] -= taken;
                    loose += taken;
                }
                if (loose < 1) continue;
                ledge.path = null;
                for (let n = Math.min(7, Math.ceil(loose / 4)); n > 0 && crumbs.length < 90; n--) {
                    crumbs.push({
                        x: x + random(-14, 14), y: base - random(1, heights[near] + 7), size: random(3, 7),
                        vx: push * random(3, 9) + random(-22, 22), vy: random(-70, -10), life: 1
                    });
                }
            }
        }

        function outline(ledge) {
            const { edge, gap } = ledge, path = new Path2D(), top = i => edge[i] - heights[i];
            // Round off the bumps for drawing only.
            let heights = ledge.heights;
            for (let pass = 0; pass < 3; pass++) {
                heights = heights.map((h, i, all) => (all[Math.max(0, i - 1)] + h * 2 + all[Math.min(all.length - 1, i + 1)]) / 4);
            }
            path.moveTo(0, top(0));
            for (let i = 1; i < heights.length; i++) {
                path.quadraticCurveTo((i - 1) * gap, top(i - 1), (i - .5) * gap, (top(i - 1) + top(i)) / 2);
            }
            ledge.crest = new Path2D(path);
            // The underside hangs a little over the edge, so snow still reads as snow on a white card.
            const hang = i => edge[i] + Math.min(5.5, heights[i] * .55) * (.62 + .38 * Math.sin(i * gap * .085 + ledge.box.width));
            const last = heights.length - 1;
            const under = new Path2D(); // Its shadow, only where the snow is thick enough to cast one.
            let drawing = false;
            path.lineTo(last * gap, hang(last));
            for (let i = last; i > 0; i--) {
                const curve = [i * gap, hang(i), (i - .5) * gap, (hang(i) + hang(i - 1)) / 2];
                path.quadraticCurveTo(...curve);
                if (heights[i] < 2.6) { drawing = false; continue; }
                if (!drawing) under.moveTo(curve[0], curve[1]);
                drawing = true;
                under.quadraticCurveTo(...curve);
            }
            ledge.under = under;
            path.closePath();
            ledge.path = path;
            ledge.peak = Math.max(...heights);
        }

        function draw(context, time, elapsed, shown) {
            if (time - checked > 400) { checked = time; look(); }
            const dark = !phone.matches && hero.classList.contains('lights-off');
            night = Math.max(0, Math.min(1, night + (dark ? elapsed : -elapsed * 1.4)));
            for (const [element, ledge] of ledges) {
                ledge.shown = Math.max(0, Math.min(1, ledge.shown + (ledge.visible ? elapsed * 3 : -elapsed * 8)));
                if (!ledge.visible && !ledge.shown) continue;
                if (!measure(element, ledge)) { ledge.shown = 0; continue; }
                ledge.tint += (ledge.solid - ledge.tint) * Math.min(1, elapsed * 6);
                if (!ledge.path) outline(ledge);
                if (ledge.peak < .3) continue;
                const { left, top } = ledge.box;
                context.save();
                if (ledge.frame) {
                    const edge = ledge.frame.getBoundingClientRect();
                    context.beginPath();
                    context.rect(edge.left, edge.top, edge.width, edge.height);
                    context.clip();
                }
                context.globalAlpha = shown * ledge.shown * ledge.tint;
                context.translate(left, top);
                // A soft shadow on whatever is underneath, then the snow, cooler towards the bottom.
                context.lineCap = 'round';
                for (const [thickness, colour] of [[6, 'rgba(70,96,128,.07)'], [3, 'rgba(70,96,128,.13)']]) {
                    context.strokeStyle = colour;
                    context.lineWidth = thickness;
                    context.stroke(ledge.under);
                }
                const shade = context.createLinearGradient(0, -ledge.peak, 0, 5);
                shade.addColorStop(0, '#FFFFFF');
                shade.addColorStop(.45, '#F4F9FD');
                shade.addColorStop(1, '#C2D4E6');
                context.fillStyle = shade;
                context.fill(ledge.path);
                context.strokeStyle = 'rgba(120,148,178,.42)';
                context.lineWidth = .8;
                context.stroke(ledge.crest);
                // Snow is only faintly lit once the bulb is off.
                if (night) {
                    context.globalAlpha *= night;
                    context.fillStyle = 'rgba(40,31,27,.56)';
                    context.fill(ledge.path);
                }
                context.restore();
            }
            const box = card();
            if (box?.box && box.heights && box.shown) snowballs.draw(context, box, elapsed, shown * box.shown * box.tint, night);
            const shelf = [...ledges].find(([element]) => element.matches('.hero-image img'))?.[1];
            lights(context, shelf?.box, time / 1000, elapsed, dark, (shelf?.shown ?? 0) * shown);
            const { soft } = sprites();
            crumbs = crumbs.filter(crumb => {
                crumb.vy += 420 * elapsed;
                crumb.vx *= 1 - 1.6 * elapsed;
                crumb.x += crumb.vx * elapsed;
                crumb.y += crumb.vy * elapsed;
                crumb.life -= elapsed * .9;
                context.globalAlpha = Math.max(0, crumb.life) * shown;
                context.drawImage(soft, crumb.x - crumb.size / 2, crumb.y - crumb.size / 2, crumb.size, crumb.size);
                return crumb.life > 0 && crumb.y < innerHeight + 10;
            });
            context.globalAlpha = 1;
        }

        const forget = event => {
            last = null;
            const box = card();
            if (event.pointerType === 'mouse' && box?.visible && box.heights) snowballs.press(event, box);
        };
        window.addEventListener('pointermove', sweep, { passive: true });
        window.addEventListener('pointerdown', forget, { passive: true });
        document.addEventListener('bookshelf:cardmove', shake);
        return {
            draw, land,
            // All of the snow slides off at once.
            clear() {
                const box = card();
                if (box?.box) snowballs.clear(box);
                for (const ledge of ledges.values()) shed(ledge);
            },
            get night() { return night; },
            destroy() {
                window.removeEventListener('pointermove', sweep);
                window.removeEventListener('pointerdown', forget);
                document.removeEventListener('bookshelf:cardmove', shake);
                ledges.clear();
            }
        };
    }

    function create(host, preview = false) {
        let enabled = false, leaving = false, canvas, context, frame = 0, lastTime = 0, shown = 0;
        let width = 0, height = 0, flakes = [], piles = null, wasCalm = null;
        // The login page gets a light sprinkle, with nothing large drifting over the form.
        const light = !preview && Boolean(document.querySelector('.login-container'));
        // On phones the dashboard gets only a few small flakes.
        const sparse = () => !preview && phone.matches && Boolean(document.querySelector('.dashboard-flow'));
        const observer = new ResizeObserver(resize);
        if (preview) observer.observe(host);

        // Depth runs from 0 (far, small, slow) to 1 (close, large, quick).
        function flake(share) {
            const { soft, near, crystals } = sprites();
            const base = {
                x: Math.random(), y: Math.random(), phase: random(0, 6.28), pace: random(.5, 1.1),
                turn: random(0, 6.28), spin: 0, tumble: 0, settles: Math.random() < .75
            };
            if (share < .5) {
                const depth = random(0, .3);
                return { ...base, image: soft, depth, size: 3 + depth * 8, alpha: .6 + depth, sway: 6 };
            }
            if (share < .82) {
                const depth = random(.35, .65);
                return { ...base, image: soft, depth, size: 5 + depth * 9, alpha: .95, sway: 11 };
            }
            if (share < .92) {
                const depth = random(.5, .85);
                return {
                    ...base, image: crystals[Math.floor(Math.random() * crystals.length)], depth,
                    size: 10 + depth * 11, alpha: 1, sway: 16,
                    spin: random(.15, .5) * (Math.random() < .5 ? -1 : 1), tumble: random(.4, .9)
                };
            }
            return { ...base, image: near, depth: 1, size: random(22, 40), alpha: .55, sway: 22 };
        }

        function resize() {
            if (!canvas) return;
            width = preview ? host.clientWidth : window.innerWidth;
            height = preview ? host.clientHeight : window.innerHeight;
            const ratio = Math.min(window.devicePixelRatio || 1, 2);
            canvas.width = Math.max(1, Math.round(width * ratio));
            canvas.height = Math.max(1, Math.round(height * ratio));
            context.setTransform(ratio, 0, 0, ratio, 0, 0);
            context.imageSmoothingQuality = 'high';
            // Positions are fractions of the screen, so flakes stay put when it changes size.
            const calm = light || sparse();
            if (calm !== wasCalm) { flakes = []; wasCalm = calm; }
            const count = preview ? 34 : sparse() ? 8 : light ? Math.round(Math.min(34, Math.max(14, width * height / 30000)))
                : Math.round(Math.min(104, Math.max(35, width * height / 10600)));
            while (flakes.length < count) flakes.push(flake(((flakes.length * 37) % 100) / 100 * (sparse() ? .6 : light ? .86 : 1)));
            flakes.length = count;
            flakes.sort((a, b) => a.depth - b.depth);
        }

        function draw(time) {
            frame = requestAnimationFrame(draw);
            const elapsed = Math.min((time - (lastTime || time)) / 1000, .05);
            lastTime = time;
            if (!width || !height) return;
            shown = Math.max(0, Math.min(1, shown + (leaving ? -elapsed / 1.6 : elapsed / 2.5)));
            if (leaving && !shown) { leaving = enabled = false; sync(); return; }
            const now = time / 1000;
            // A slow breeze with an occasional stronger gust, shared by every flake.
            const gust = Math.max(0, Math.sin(now * .11 + 1.3)) ** 6;
            const wind = Math.sin(now * .17) * 7 + Math.sin(now * .43 + 2) * 4 + gust * 34;
            context.clearRect(0, 0, width, height);
            piles?.draw(context, time, elapsed, shown);
            for (const f of flakes) {
                const above = f.y;
                const speed = 16 + f.depth * 46;
                const drift = wind * (.35 + f.depth) + Math.sin(now * f.pace + f.phase) * f.sway;
                f.y += speed * (1 + .12 * Math.sin(now * f.pace * .7 + f.phase)) * elapsed / height;
                f.x += drift * elapsed / width;
                f.turn += f.spin * elapsed;
                const edgeX = f.size / width, edgeY = f.size / height;
                const landed = piles && !leaving && f.settles && f.depth < 1 && piles.land(f.x * width, above * height, f.y * height, f);
                if (landed || f.y > 1 + edgeY) { f.y = -edgeY; f.x = Math.random(); f.settles = Math.random() < .75; }
                if (f.x > 1 + edgeX) f.x = -edgeX; else if (f.x < -edgeX) f.x = 1 + edgeX;
                context.globalAlpha = f.alpha * shown * (wasCalm ? .75 : 1) * (1 - .5 * (piles?.night ?? 0));
                if (f.spin) {
                    context.save();
                    context.translate(f.x * width, f.y * height);
                    context.rotate(f.turn);
                    // Tip the crystal towards and away from the viewer as it falls.
                    context.scale(1, .55 + .45 * Math.abs(Math.cos(now * f.tumble + f.phase)));
                    context.drawImage(f.image, -f.size / 2, -f.size / 2, f.size, f.size);
                    context.restore();
                } else {
                    context.drawImage(f.image, f.x * width - f.size / 2, f.y * height - f.size / 2, f.size, f.size);
                }
            }
            context.globalAlpha = 1;
        }

        function sync() {
            cancelAnimationFrame(frame);
            frame = 0;
            lastTime = 0;
            if (!enabled || reducedMotion.matches) {
                canvas?.remove();
                canvas = null;
                shown = 0;
                piles?.destroy();
                piles = null;
                return;
            }
            if (!canvas) {
                canvas = document.createElement('canvas');
                canvas.className = 'site-snowfall' + (preview ? ' site-snowfall-preview' : '');
                canvas.setAttribute('aria-hidden', 'true');
                context = canvas.getContext('2d');
                if (!context) { canvas = null; return; }
                host.appendChild(canvas);
                resize();
            }
            if (!preview && isHomepage()) piles ||= createPiles();
            if (!document.hidden) frame = requestAnimationFrame(draw);
        }

        window.addEventListener('resize', resize);
        document.addEventListener('visibilitychange', sync);
        reducedMotion.addEventListener('change', sync);
        return {
            setEnabled(value) { enabled = value === true; leaving = false; sync(); },
            // Let the snow clear before stopping.
            fadeOut() {
                if (!canvas) { enabled = false; sync(); return; }
                leaving = true;
                piles?.clear();
            },
            destroy() {
                enabled = false;
                sync();
                observer.disconnect();
                window.removeEventListener('resize', resize);
                document.removeEventListener('visibilitychange', sync);
                reducedMotion.removeEventListener('change', sync);
            }
        };
    }

    window.BookshelfSnowfall = {create};

    const seasons = {
        autumn: { file: 'site-autumn.js?v=6', made: 'BookshelfAutumn', thing: 'leaves', label: 'Autumn leaves',
            icon: '<path d="M12 3.2c4.4 3.6 6.2 7.6 5.4 11.4-.6 2.6-2.8 4.4-5.4 5.2-2.6-.8-4.8-2.6-5.4-5.2C5.8 10.8 7.6 6.8 12 3.2Z"/><path d="M12 8v14M12 13.5l3-2.6M12 16.5l-3-2.6"/>' },
        diwali: { file: 'site-diwali.js?v=1', made: 'BookshelfDiwali', thing: 'the diyas', label: 'Diwali diyas',
            icon: '<path d="M4 14.5h16c-.6 3.6-3.6 5.7-8 5.7s-7.4-2.1-8-5.7Z"/><path d="M12 3.3c1.8 2.2 2.9 3.8 2.9 5.4a2.9 2.9 0 0 1-5.8 0c0-1.6 1.1-3.2 2.9-5.4Z"/>' },
        exam: { file: 'site-exam.js?v=1', made: 'BookshelfExam', thing: 'exam mode', label: 'Exam time',
            icon: '<path d="M12 6.8C10 5.3 7.3 4.7 4 4.9v12.9c3.3-.2 6 .4 8 1.9 2-1.5 4.7-2.1 8-1.9V4.9c-3.3-.2-6 .4-8 1.9Z"/><path d="M12 6.8v12.9"/>' },
        lohri: { file: 'site-lohri.js?v=1', made: 'BookshelfLohri', thing: 'the bonfire', label: 'Lohri bonfire',
            icon: '<path d="M12.4 2.8c.6 3.4 5.6 6 5.6 11a6 6 0 0 1-12 0c0-2.3 1.2-3.9 2.5-5.3.2 1.5.8 2.3 1.7 2.8-.3-3.400.5-6.300 2.200-8.500Z"/><path d="M12 20c-1.700 0-2.800-1.200-2.800-2.800 0-1.700 1.500-2.700 2.800-4.200 1.300 1.500 2.800 2.500 2.800 4.200 0 1.600-1.100 2.800-2.800 2.800Z"/>' }
    };

    function loadSeason({ file: name, made }) {
        return new Promise((resolve, reject) => {
            const file = document.createElement('script');
            file.src = new URL(name, script.src).href;
            file.onload = () => resolve(window[made]);
            file.onerror = reject;
            document.head.append(file);
        });
    }

    const endpoint = script?.dataset.settingsUrl;
    if (!endpoint) return;
    fetch(endpoint, {credentials: 'same-origin', cache: 'no-store'})
        .then(response => response.ok ? response.json() : null)
        .then(settings => {
            const season = settings?.season ?? (settings?.snowfall_enabled === true ? 'winter' : 'off');
            // Snow falls everywhere; the other seasons belong to the homepage, and autumn to the dashboard as well.
            const other = seasons[season], dashboard = season === 'autumn' && document.querySelector('.dashboard-flow');
            if (season !== 'winter' && !(other && (isHomepage() || dashboard))) return;
            const maker = other ? loadSeason(other).catch(() => null) : Promise.resolve(window.BookshelfSnowfall);
            // Each visitor can switch the effect off for themselves; the choice holds on every page and in every season.
            const key = 'bookshelf_snow', button = document.querySelector('.snow-switch');
            let wanted = true, effect = null;
            try { wanted = localStorage.getItem(key) !== 'off'; } catch (_) { /* Storage may be blocked. */ }
            const label = () => {
                button.setAttribute('aria-checked', String(wanted));
                button.title = `Turn ${other ? other.thing : 'snow'} ${wanted ? 'off' : 'on'}`;
            };
            const show = () => maker.then(made => { if (wanted && made) (effect ||= made.create(document.body)).setEnabled(true); });
            if (button) {
                if (other) {
                    button.classList.add(`is-${season}`);
                    button.setAttribute('aria-label', other.label);
                    button.querySelector('svg').innerHTML = other.icon;
                }
                label();
                button.hidden = false;
                button.addEventListener('click', () => {
                    wanted = !wanted;
                    try { localStorage.setItem(key, wanted ? 'on' : 'off'); } catch (_) { /* Lasts for this page only. */ }
                    label();
                    if (wanted) show(); else effect?.fadeOut();
                });
            }
            // On the homepage, wait for the opening curtain to lift.
            Promise.resolve(window.bookshelfLoader?.finished).then(() => { if (wanted) show(); });
        })
        .catch(() => { /* Decorative effects never block the page. */ });
})();
