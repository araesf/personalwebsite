// ============================================
// Halftone-dithered backdrop
//
// A full-screen WebGL quad drawing a fixed grid of equal squares. A
// domain-warped fbm field is sampled once per cell and sets only that
// square's ink density, so the pattern drifts without any size changes.
//
// Each square gets its own fixed gray, from black to light gray.
// ============================================

const PALETTE = {
    bg: [1.0, 1.0, 1.0],        // #ffffff
    bgDark: [0.0, 0.0, 0.0]     // #000000
};

const PITCH = 9;        // dot cell size, CSS px
const MAX_DPR = 2;

const VERT = `
attribute vec2 aPos;
void main() {
    gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;

uniform vec2  uRes;
uniform vec2  uDrift;
uniform float uPitch;
uniform vec3  uBg;
uniform float uDark;       // 0 light theme, 1 dark theme
uniform vec2  uMouse;      // cursor, canvas px (GL y-up), eased
uniform float uHover;      // 0..1, fades out when the cursor leaves
uniform vec4  uRip[6];     // ripples: xy origin (px), z age (s), w strength
uniform vec4  uText;       // text block bounds, canvas px: x0, y0, x1, y1 (y-up)

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Full hue wheel, so a cell can land on any colour rather than a fixed set.
vec3 hsv2rgb(vec3 c) {
    vec3 k = abs(fract(c.xxx + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
    return c.z * mix(vec3(1.0), clamp(k - 1.0, 0.0, 1.0), c.y);
}

float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
        v += a * vnoise(p);
        p = rot * p * 2.02;
        a *= 0.5;
    }
    return v;
}

void main() {
    // Sample the field once per cell so every dot in a cell agrees.
    vec2 cell = floor(gl_FragCoord.xy / uPitch);
    vec2 center = (cell + 0.5) * uPitch;


    vec2 p = center / uRes.y;          // aspect-correct

    // uDrift travels a bounded loop, so these coordinates never grow. Letting
    // elapsed time march into them directly costs fp32 precision inside
    // hash(); the field flattens and the quantizer below then snaps the whole
    // right half to a single level — one solid slab.
    vec2 q = vec2(
        fbm(p * 1.4 + uDrift),
        fbm(p * 1.4 + uDrift.yx + vec2(5.2, 1.3))
    );
    float n = fbm(p * 1.35 + q * 1.9 + uDrift * 0.5);
    n = smoothstep(0.30, 0.74, n);

    // Anchor the field to the right edge and taper it off toward the left,
    // so it thins out into the baseline grid instead of ending on a hard line.
    float side = smoothstep(0.14, 0.82, center.x / uRes.x);
    n *= side;

    // Cursor: a soft lens of ink around the pointer, plus rings that spread
    // out from wherever it has been. Distances are measured in cells so the
    // effect looks the same at any pixel density.
    float dm = distance(center, uMouse) / uPitch;
    float lens = uHover * exp(-dm * dm / 60.0);

    float wave = 0.0;
    for (int i = 0; i < 6; i++) {
        vec4 r = uRip[i];
        if (r.w > 0.0) {
            float dr = distance(center, r.xy) / uPitch;
            float front = r.z * 26.0;                 // cells per second
            float ring = exp(-(dr - front) * (dr - front) / 9.0);
            wave += r.w * ring * exp(-r.z * 1.8);
        }
    }

    // Over the text the cursor effects drop to a faint wash so the words stay
    // readable. The change is eased across a margin of a few cells around the
    // text block, so ripples soften as they pass under it instead of cutting off.
    vec2 out_ = max(max(uText.xy - center, center - uText.zw), 0.0);
    float overText = 1.0 - smoothstep(0.0, 5.0, length(out_) / uPitch);
    float reach = mix(1.0, 0.35, overText);

    // Kept out of the quantizer below: the cursor only tints each square a
    // little darker, smoothly, instead of jumping it up whole steps.
    float touch = reach * clamp(0.5 * lens + 0.6 * wave, 0.0, 1.0);

    // Quantize after the taper into a few flat opacity steps.
    float v = clamp(floor(n * 4.0) / 3.0, 0.0, 1.0);

    // Every cell is the same square on a fixed grid; only its ink changes.
    float half_ = 0.5 * uPitch * 0.62;
    vec2 d = abs(gl_FragCoord.xy - center);
    float mask = 1.0 - smoothstep(half_ - 0.5, half_ + 0.5, max(d.x, d.y));

    // Hue is drawn per cell from the cell's own coordinate — a fixed random
    // colour each, confetti rather than regions. Hashing the cell (not the
    // fragment) keeps every dot solid, and keeping time out of it means the
    // colours hold still while the field drifts underneath them.
    float shade = hash(cell + 17.3);
    // Black through light gray on white; flipped to white through dark gray
    // on the dark theme.
    vec3 ink = mix(vec3(mix(0.0, 0.8, shade)), vec3(mix(1.0, 0.3, shade)), uDark);

    float density = mask * (mix(0.06, 0.55, v) + 0.16 * touch);
    gl_FragColor = vec4(mix(uBg, ink, density), 1.0);
}
`;

function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.warn('shader:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

function initBackdrop() {
    const canvas = document.getElementById('bg');
    if (!canvas) return;

    const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return; // page still reads fine on the flat background

    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return;

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn('program:', gl.getProgramInfoLog(program));
        return;
    }
    gl.useProgram(program);

    // Single triangle covering the viewport.
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(program, 'uRes');
    const uDrift = gl.getUniformLocation(program, 'uDrift');
    const uPitch = gl.getUniformLocation(program, 'uPitch');

    const uBg = gl.getUniformLocation(program, 'uBg');
    const uDark = gl.getUniformLocation(program, 'uDark');
    const uMouse = gl.getUniformLocation(program, 'uMouse');
    const uHover = gl.getUniformLocation(program, 'uHover');
    const uRip = gl.getUniformLocation(program, 'uRip');
    const uText = gl.getUniformLocation(program, 'uText');

    // Bounds of the visible text (union of the page's blocks), so the shader
    // can calm the ripples down over it.
    function measureText() {
        const shell = document.querySelector('.shell');
        if (!shell) return;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const el of shell.children) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top);
            x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
        }
        if (x0 === Infinity) return;
        const H = canvas.height;
        gl.uniform4f(uText, x0 * dpr, H - y1 * dpr, x1 * dpr, H - y0 * dpr);
    }

    // Theme: read the page background so the canvas always matches the CSS.
    function applyTheme() {
        const dark = document.documentElement.dataset.themeResolved === 'dark';
        gl.uniform3fv(uBg, dark ? PALETTE.bgDark : PALETTE.bg);
        gl.uniform1f(uDark, dark ? 1 : 0);
    }
    applyTheme();
    document.addEventListener('themechange', applyTheme);

    let dpr = 1;

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        const w = Math.floor(canvas.clientWidth * dpr);
        const h = Math.floor(canvas.clientHeight * dpr);
        if (canvas.width === w && canvas.height === h) return false;
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.uniform2f(uRes, w, h);
        gl.uniform1f(uPitch, PITCH * dpr);
        measureText();
        return true;
    }

    // Cos/sin keep the drift inside a bounded loop, and JS computes it in
    // double precision, so the shader never sees a large coordinate.
    // ---- Pointer -------------------------------------------------------
    // The lens eases toward the pointer; every PITCH*6 px of travel (or a
    // click/tap) drops a ripple that expands and fades over ~2.5 s.
    const MAX_RIPPLES = 6;
    const ripples = [];                  // {x, y, age, strength} in CSS px
    const target = { x: -9999, y: -9999 };
    const eased = { x: -9999, y: -9999 };
    let hover = 0, hoverTarget = 0;
    let lastDrop = null;

    function addRipple(x, y, strength) {
        ripples.push({ x, y, age: 0, strength });
        if (ripples.length > MAX_RIPPLES) ripples.shift();
    }

    window.addEventListener('pointermove', (e) => {
        if (eased.x < -9000) { eased.x = e.clientX; eased.y = e.clientY; }
        target.x = e.clientX; target.y = e.clientY;
        hoverTarget = 1;
        if (!lastDrop || Math.hypot(e.clientX - lastDrop.x, e.clientY - lastDrop.y) > PITCH * 6) {
            addRipple(e.clientX, e.clientY, 0.5);
            lastDrop = { x: e.clientX, y: e.clientY };
        }
    }, { passive: true });

    window.addEventListener('pointerdown', (e) => {
        addRipple(e.clientX, e.clientY, 0.9);
    }, { passive: true });

    document.addEventListener('pointerleave', () => { hoverTarget = 0; });
    document.documentElement.addEventListener('mouseleave', () => { hoverTarget = 0; });

    const ripBuf = new Float32Array(MAX_RIPPLES * 4);
    let prev = null;

    function render(seconds) {
        const dt = prev === null ? 0 : Math.min(seconds - prev, 0.1);
        prev = seconds;

        const t = seconds * 0.035;
        gl.uniform2f(uDrift, Math.cos(t) * 0.8, Math.sin(t * 0.8) * 0.8);

        const k = 1 - Math.exp(-dt * 10);
        eased.x += (target.x - eased.x) * k;
        eased.y += (target.y - eased.y) * k;
        hover += (hoverTarget - hover) * (1 - Math.exp(-dt * 4));
        gl.uniform2f(uMouse, eased.x * dpr, canvas.height - eased.y * dpr);
        gl.uniform1f(uHover, hover);

        for (const r of ripples) r.age += dt;
        while (ripples.length && ripples[0].age > 2.5) ripples.shift();
        ripBuf.fill(0);
        ripples.forEach((r, i) => {
            ripBuf.set([r.x * dpr, canvas.height - r.y * dpr, r.age, r.strength], i * 4);
        });
        gl.uniform4fv(uRip, ripBuf);

        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    resize();
    measureText();
    // Re-measure after fitToScreen has settled the type size.
    window.addEventListener('load', () => requestAnimationFrame(measureText));
    document.fonts && document.fonts.ready.then(() => requestAnimationFrame(measureText));
    window.addEventListener('resize', () => requestAnimationFrame(measureText));

    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (still.matches) {
        render(0);
        window.addEventListener('resize', () => { resize(); render(0); });
        return;
    }

    let frame = null;

    function loop(now) {
        resize();
        render(now / 1000);
        frame = requestAnimationFrame(loop);
    }

    function start() {
        if (frame === null) frame = requestAnimationFrame(loop);
    }

    function stop() {
        if (frame !== null) {
            cancelAnimationFrame(frame);
            frame = null;
        }
    }

    // Don't burn cycles on a hidden tab.
    document.addEventListener('visibilitychange', () => {
        document.hidden ? stop() : start();
    });

    window.addEventListener('resize', resize);
    start();
}

initBackdrop();


// ============================================
// Theme
//
// Follows the system setting unless the visitor picks one with the footer
// toggle; that choice is remembered in localStorage when it's available.
// ============================================

const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function storedTheme() {
    try { return localStorage.getItem('theme'); } catch (e) { return null; }
}

function resolveTheme() {
    const root = document.documentElement;
    const chosen = root.dataset.theme;           // 'light' | 'dark' | undefined
    const resolved = chosen || (systemDark.matches ? 'dark' : 'light');
    root.dataset.themeResolved = resolved;
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.textContent = resolved === 'dark' ? 'Light' : 'Dark';
    document.dispatchEvent(new Event('themechange'));
}

(function initTheme() {
    const saved = storedTheme();
    if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
    resolveTheme();
    systemDark.addEventListener('change', resolveTheme);

    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const next = document.documentElement.dataset.themeResolved === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem('theme', next); } catch (e) {}
        resolveTheme();
    });
})();

// ============================================
// Fit to one screen
//
// The page never scrolls. If the content is taller than the viewport (small
// phones, landscape, long copy), step the root font size down until it fits.
// Everything is sized in rem, so the whole layout scales together.
// ============================================

function fitToScreen() {
    const root = document.documentElement;
    const shell = document.querySelector('.shell');
    if (!shell) return;

    root.style.fontSize = '';                 // start from the CSS size
    let size = parseFloat(getComputedStyle(root).fontSize);
    const tooTall = () => shell.scrollHeight > window.innerHeight;

    while (tooTall() && size > 6) {
        size -= 0.25;
        root.style.fontSize = size + 'px';
    }
}

window.addEventListener('resize', fitToScreen);
window.addEventListener('orientationchange', fitToScreen);
window.addEventListener('load', fitToScreen);
fitToScreen();

// ============================================
// 8-bit dog
//
// A little pixel dog that wanders along the bottom of the page, stops to sit
// now and then, and hops when you click it. Drawn as SVG rects in the text
// colour so it follows the light/dark theme.
// ============================================

(function initDog() {
    // '#' body, 'o' eye (background colour), '.' empty. Facing right.
    const TOP = [
        '...........#....',
        '..........###...',
        '.#........#o###.',
        '.#.......######.',
        '..#.....#####...',
        '..#########.....',
        '..#########.....',
        '..#########.....',
    ];
    const LEGS = {
        stand: ['..#.#....#.#....', '..#.#....#.#....'],
        step:  ['..#.#....#.#....', '.#...#..#...#...'],
        sit:   ['..##.....#.#....', '.###.....#.#....'],
    };
    const PX = 4;
    const W = 16, H = TOP.length + 2;

    function svg(rows) {
        let rects = '';
        rows.forEach((row, y) => [...row].forEach((c, x) => {
            if (c === '#') rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
            if (c === 'o') rects += `<rect x="${x}" y="${y}" width="1" height="1" style="fill:var(--bg)"/>`;
        }));
        return `<svg viewBox="0 0 ${W} ${H}" width="${W * PX}" height="${H * PX}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
    }
    const frames = {
        stand: svg([...TOP, ...LEGS.stand]),
        step: svg([...TOP, ...LEGS.step]),
        sit: svg([...TOP.slice(0, 5), '..#######........'.slice(0, 16), '.#########......', '.#########......', ...LEGS.sit]),
    };

    const dog = document.createElement('div');
    dog.className = 'dog';
    dog.title = 'woof';
    document.body.appendChild(dog);

    let x = Math.random() * Math.max(0, window.innerWidth - W * PX);
    let dir = Math.random() < 0.5 ? 1 : -1;
    let state = 'walk', stateLeft = 3 + Math.random() * 4;
    let stepClock = 0, frame = 'stand', hop = 0;
    const SPEED = 38;                    // px per second

    function draw() {
        dog.innerHTML = frames[frame];
        dog.style.transform = `translate(${x}px, ${-hop}px) scaleX(${dir})`;
    }

    dog.addEventListener('click', () => {
        if (hop > 0) return;
        let t = 0;
        const jump = (now) => {
            t += 16;
            hop = Math.max(0, Math.sin((t / 360) * Math.PI) * 18);
            draw();
            if (t < 360) requestAnimationFrame(jump); else { hop = 0; draw(); }
        };
        requestAnimationFrame(jump);
    });

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        frame = 'sit'; draw();
        return;
    }

    let prev = null;
    function tick(now) {
        const dt = prev === null ? 0 : Math.min((now - prev) / 1000, 0.1);
        prev = now;
        const maxX = Math.max(0, window.innerWidth - W * PX);

        stateLeft -= dt;
        if (stateLeft <= 0) {
            if (state === 'walk') { state = 'sit'; stateLeft = 2 + Math.random() * 3; }
            else {
                state = 'walk'; stateLeft = 4 + Math.random() * 6;
                if (Math.random() < 0.4) dir = -dir;
            }
        }

        if (state === 'walk') {
            x += dir * SPEED * dt;
            if (x <= 0) { x = 0; dir = 1; }
            if (x >= maxX) { x = maxX; dir = -1; }
            stepClock += dt;
            if (stepClock > 0.16) { stepClock = 0; frame = frame === 'step' ? 'stand' : 'step'; }
        } else {
            frame = 'sit';
        }
        draw();
        requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
})();
