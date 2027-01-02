// A still patch of sunlight on the laptop menu's Contribution button. Specks of dust glide through it from left to right
// and light up while they cross. Phones, even turned sideways, and browsers without WebGL keep the plain button.
(() => {
    'use strict';
    const button = document.querySelector('.sidebar-nav .nav-item[aria-label="Contribution"]');
    if (!button) return;
    const LIGHT = `precision highp float;
uniform vec2 size; uniform float time, lift;
float any(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
float grain(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
    // Measured in button heights, from the top left corner.
    vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / size.y;
    float wide = size.x / size.y, sun = exp(-pow((p.x - wide * .74) / 1.45, 2.)), dust = 0.;
    for (float i = 0.; i < 26.; i++) {
        // Each speck keeps its own height and pace; the near ones are larger, softer and quicker.
        float k = i + 41., near = any(k + 2.3); near *= near;
        float way = fract(any(k + 1.1) + time * mix(.013, .030, near) * (.85 + .3 * any(k + 7.7)));
        vec2 away = p - vec2(way * (wide + .5) - .25, .10 + .80 * fract(i * .618 + any(41.)));
        float far = dot(away, away), core = mix(.017, .034, near), halo = mix(.06, .15, near);
        float shine = (.72 + .28 * sin(time * .5 + k * 2.4)) * mix(.55, 1., any(k + 4.2));
        dust += (exp(-far / (core * core)) * .95 + exp(-far / (halo * halo)) * .20) * shine;
    }
    dust *= mix(1., .25 + 1.5 * sun, .75) * .66 * mix(.60, 1., smoothstep(1.6, 2.9, p.x)); // Quieter under the word.
    float light = (dust + .165 * sun * (.85 + .15 * sin(time * .16))) * (1. + .45 * lift);
    light = 1. - exp(-light * 1.15);
    vec3 tone = mix(vec3(.82, .50, .16), vec3(1., .78, .40), smoothstep(.05, .55, light));
    tone = mix(tone, vec3(1., .93, .76), smoothstep(.5, 1., light));
    float seen = clamp(light * .88 + (grain(gl_FragCoord.xy) - .5) / 190., 0., 1.); // The grain keeps soft light from showing bands.
    gl_FragColor = vec4(tone * seen, seen);
}`;
    const laptop = matchMedia('(min-width: 821px) and (hover: hover) and (pointer: fine)'), calm = matchMedia('(prefers-reduced-motion: reduce)');
    let canvas = null, gl = null, place = {}, frame = 0, over = false, lift = 0;

    function prepare() {
        canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        gl = canvas.getContext('webgl', { antialias: false, depth: false });
        if (!gl) return false;
        const program = gl.createProgram();
        for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'], [gl.FRAGMENT_SHADER, LIGHT]]) {
            const shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            gl.attachShader(program, shader);
        }
        gl.bindAttribLocation(program, 0, 'p');
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        place = Object.fromEntries(['size', 'time', 'lift'].map(name => [name, gl.getUniformLocation(program, name)]));
        canvas.addEventListener('webglcontextlost', stop);
        return true;
    }

    function draw(now) {
        frame = 0;
        const sharp = Math.min(devicePixelRatio || 1, 2), width = Math.round(canvas.clientWidth * sharp), height = Math.round(canvas.clientHeight * sharp);
        if (width && height) {
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
                gl.viewport(0, 0, width, height);
            }
            lift += ((over ? 1 : 0) - lift) * .04;
            gl.uniform2f(place.size, width, height);
            gl.uniform1f(place.time, calm.matches ? 40 : now / 1000 + 40);
            gl.uniform1f(place.lift, calm.matches ? 0 : lift);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        if (!calm.matches) frame = requestAnimationFrame(draw);
    }

    function stop() {
        cancelAnimationFrame(frame);
        frame = 0;
        canvas?.remove();
        canvas = null;
        button.classList.remove('has-light');
    }

    function start() {
        if (!laptop.matches) { if (canvas) stop(); return; }
        if (!canvas) {
            if (!prepare()) { canvas = null; return; }
            button.classList.add('has-light');
            button.prepend(canvas);
        }
        if (!frame) frame = requestAnimationFrame(draw);
    }

    button.addEventListener('pointerenter', () => { over = true; });
    button.addEventListener('pointerleave', () => { over = false; });
    // A still picture is drawn again when the window changes, so it stays sharp.
    window.addEventListener('resize', () => { if (calm.matches) start(); });
    laptop.addEventListener('change', start);
    calm.addEventListener('change', start);
    start();
})();
