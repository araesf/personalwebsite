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
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2  uRes;
uniform vec2  uDrift;
uniform vec4  uCloud;      // cloud: centre x, centre y, height (canvas px, y-up), w = 1 if shown
uniform vec3  uBolt;       // lightning: x (canvas px), strength 0..1, shape seed
uniform float uSky;        // 0 = storm (dark theme), 1 = sunny (light theme), eased between
uniform float uCloudGap;   // distance between cloud centres, canvas px
uniform float uTime;       // seconds, wrapped hourly to stay precise
uniform float uPitch;
uniform vec3  uBg;
uniform float uDark;       // 0 light theme, 1 dark theme
uniform vec2  uMouse;      // cursor, canvas px (GL y-up), eased
uniform float uHover;      // 0..1, fades out when the cursor leaves
uniform vec4  uRip[6];     // ripples: xy origin (px), z age (s), w strength
uniform vec4  uText[32];   // one box per piece of text, canvas px: x0, y0, x1, y1 (y-up)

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


    // One row of ten storm clouds that stay put, close enough together that
    // neighbours touch and overlap. They hang from roughly one baseline,
    // snapped to the grid, and vary in size.
    float cloudF = 0.0;
    float cloudLow = 9.0;      // how far above the row's baseline this cell is
    float n = 0.0;
    if (uCloud.w > 0.5) {
        float span = 10.0 * uCloudGap;
        float baseY = floor((uCloud.y - 0.4 * uCloud.z) / uPitch) * uPitch;
        cloudLow = (center.y - baseY) / uPitch;       // cells above the shared baseline
        for (int i = 0; i < 10; i++) {
            float fi = float(i);
            // Fixed spot in the row, nudged so the spacing isn't perfectly even.
            float px = (fi + 0.5 + 0.7 * (hash(vec2(fi, 6.6)) - 0.5)) * uCloudGap;
            float sc = mix(0.75, 1.9, hash(vec2(fi, 4.2)));   // some small, some tall
            float hh = uCloud.z * sc;
            // Undersides hang unevenly: each cloud sits 0, 1 or 2 cells low.
            float sag = floor(hash(vec2(fi, 15.3)) * 3.0) * uPitch;
            vec2 cc = vec2(uCloud.x - 0.5 * span + px, baseY - sag + 0.40 * hh);
            float br = 0.03 * sin(uTime * 0.6 + fi * 2.1);
            // q is the cell position in cloud-heights from this cloud's centre.
            vec2 q = (center - cc) / hh;
            float f = 0.0;
            f = max(f, 1.0 - length(q - vec2(-0.78, -0.06)) / (0.40 + br));
            f = max(f, 1.0 - length(q - vec2(-0.26,  0.20)) / (0.56 - br));
            f = max(f, 1.0 - length(q - vec2( 0.34,  0.13)) / (0.50 + br));
            f = max(f, 1.0 - length(q - vec2( 0.86, -0.09)) / (0.36 - br));
            f = max(f, 1.0 - length(vec2(q.x * 0.42, q.y + 0.2)) / 0.42);   // body
            f *= smoothstep(-0.46, -0.34, q.y);                             // flat base
            float fc = clamp(f * 2.4, 0.0, 1.0);
            cloudF = max(cloudF, fc);

            // Rain: short streaks falling from under the cloud, a bright head
            // and a tail fading out above it. Speed, length and timing vary
            // per column.
            float top = cc.y - 0.40 * hh;
            float row = floor((top - gl_FragCoord.y) / uPitch);   // 0 just under the cloud
            if (row >= 0.0 && abs(q.x) < 1.05 && hash(vec2(cell.x, 21.4)) < 0.2) {
                float h1 = hash(vec2(cell.x, 3.1));
                float h2 = hash(vec2(cell.x, 7.7));
                float h3 = hash(vec2(cell.x, 12.9));
                float speed = mix(7.0, 14.0, h1);                // cells per second
                float len = mix(3.0, 7.0, h2);                   // tail length, cells
                float period = top / uPitch + len + mix(4.0, 30.0, h3);
                float head = mod(uTime * speed + h3 * period, period);
                float fall = head - row;                         // cells above the head
                if (fall >= 0.0 && fall < len) {
                    float t = 1.0 - fall / len;
                    n = max(n, t * t);
                }
            }
        }
    }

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
    float overText = 0.0;
    for (int i = 0; i < 32; i++) {
        vec4 r = uText[i];
        if (r.z > r.x) {
            vec2 o = max(max(r.xy - center, center - r.zw), 0.0);
            overText = max(overText, 1.0 - smoothstep(0.0, 3.0, length(o) / uPitch));
        }
    }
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

    // Behind the text the pattern is turned well down so the words stay easy
    // to read, easing back to full strength a few cells past the text.
    float calm = 1.0 - 0.78 * overText;
    float density = mask * (0.06 * calm + 0.16 * touch);
    vec3 color = mix(uBg, ink, density);

    // Rain is blue.
    vec3 rainInk = mix(vec3(0.20, 0.47, 0.90), vec3(0.38, 0.66, 1.0), uDark);
    float storm = 1.0 - uSky;
    color = mix(color, rainInk, mask * calm * mix(0.0, 0.95, v) * step(0.001, v) * storm);

    // Cloud: soft whites on dark, soft grays on light, in a few flat steps.
    // Lightning: now and then a jagged bolt drops from one of the clouds and
    // the whole sky flickers with it.
    if (uCloud.w > 0.5 && uBolt.y > 0.01 && storm > 0.5) {
        float baseB = floor((uCloud.y - 0.4 * uCloud.z) / uPitch) * uPitch;
        float rowB = floor((baseB - gl_FragCoord.y) / uPitch);
        color = mix(color, vec3(1.0), 0.06 * uBolt.y * mask);
        if (rowB >= 0.0) {
            float zig = floor(2.5 * sin(rowB * 0.9 + uBolt.z) + 1.5 * sin(rowB * 0.31 + uBolt.z * 1.7) + 0.5);
            if (abs(cell.x - (floor(uBolt.x / uPitch) + zig)) < 0.5) {
                color = mix(color, vec3(1.0, 0.95, 0.55), mask * uBolt.y);
            }
        }
    }

    float cv = step(0.25, cloudF);   // every cloud square fully lit, no gray edge
    vec3 cloudInk = mix(vec3(0.62, 0.80, 1.0), vec3(1.0), uDark);   // pure white on dark, sky blue on light
    // Thundercloud: white on top, a heavy storm-blue belly underneath.
    vec3 belly = mix(vec3(0.30, 0.38, 0.58), vec3(0.36, 0.44, 0.66), uDark);
    cloudInk = mix(cloudInk, belly, step(cloudLow, 1.0));   // the bottom row and whatever hangs below it
    color = mix(color, cloudInk, mask * calm * cv * storm);

    // Light theme: the storm clears and a sun comes out where the clouds
    // were, a yellow disc with eight rays that slowly turn and pulse.
    if (uCloud.w > 0.5 && uSky > 0.01) {
        vec2 sv = (center - (uCloud.xy + vec2(0.0, 3.0 * uPitch))) / uPitch;   // in cells
        float sd = length(sv);
        float disc = step(sd, 4.4 * uSky);
        float ang = atan(sv.y, sv.x) + uTime * 0.12;
        float reachR = 8.2 + 0.9 * sin(uTime * 1.3);
        float ray = step(5.8, sd) * step(sd, reachR * uSky) * step(abs(sin(ang * 4.0)), 0.30);
        vec3 sunInk = mix(vec3(1.0, 0.80, 0.18), vec3(1.0, 0.62, 0.12), smoothstep(2.5, 4.4, sd));
        color = mix(color, sunInk, mask * calm * disc);
        color = mix(color, vec3(1.0, 0.72, 0.15), mask * calm * ray * uSky);
    }

    gl_FragColor = vec4(color, 1.0);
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
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uCloud = gl.getUniformLocation(program, 'uCloud');
    const uCloudGap = gl.getUniformLocation(program, 'uCloudGap');
    const uBolt = gl.getUniformLocation(program, 'uBolt');
    const uSky = gl.getUniformLocation(program, 'uSky');
    let sky = null, skyTarget = 0;
    const cloudRow = { x: 0, gap: 0, on: false };   // CSS px, for aiming lightning
    const uPitch = gl.getUniformLocation(program, 'uPitch');

    const uBg = gl.getUniformLocation(program, 'uBg');
    const uDark = gl.getUniformLocation(program, 'uDark');
    const uMouse = gl.getUniformLocation(program, 'uMouse');
    const uHover = gl.getUniformLocation(program, 'uHover');
    const uRip = gl.getUniformLocation(program, 'uRip');
    const uText = gl.getUniformLocation(program, 'uText[0]');

    // A tight box around each piece of text (each paragraph, each name, each
    // date...) rather than one big block, so the pattern flows through the
    // gaps between them and only calms down right behind the words.
    const TEXT_SEL = '.display, .intro p, .label, .row-icon, .row-name, .row-desc, .row-year, ' +
        '.quote blockquote, .quote-original, .quote figcaption, .songs, .tail a, .tail button';
    const MAX_BOXES = 32;
    const textBuf = new Float32Array(MAX_BOXES * 4);

    function measureText() {
        const range = document.createRange();
        const boxes = [];
        for (const el of document.querySelectorAll(TEXT_SEL)) {
            let r;
            if (el.tagName === 'IMG' || el.classList.contains('songs')) r = el.getBoundingClientRect();
            else { range.selectNodeContents(el); r = range.getBoundingClientRect(); }
            if (!r.width || !r.height) continue;
            // Join pieces that sit side by side on the same line.
            const near = boxes.find(b =>
                Math.min(b.y1, r.bottom) - Math.max(b.y0, r.top) > 0.5 * Math.min(b.y1 - b.y0, r.height) &&
                r.left - b.x1 < 18 && b.x0 - r.right < 18);
            if (near) {
                near.x0 = Math.min(near.x0, r.left); near.x1 = Math.max(near.x1, r.right);
                near.y0 = Math.min(near.y0, r.top); near.y1 = Math.max(near.y1, r.bottom);
            } else boxes.push({ x0: r.left, y0: r.top, x1: r.right, y1: r.bottom });
        }
        boxes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
        const H = canvas.height;
        textBuf.fill(0);
        boxes.slice(0, MAX_BOXES).forEach((b, i) => {
            textBuf.set([b.x0 * dpr, H - b.y1 * dpr, b.x1 * dpr, H - b.y0 * dpr], i * 4);
        });
        gl.uniform4fv(uText, textBuf);

        const cloud = document.querySelector('.s-cloud');
        const c = cloud && cloud.getBoundingClientRect();
        if (c && c.width) {
            // The anchor spans the open area; ten clouds are spread along it.
            const gap = c.width / 10;
            const h = c.height;                      // clouds keep their size and overlap
            gl.uniform4f(uCloud, (c.left + c.width / 2) * dpr, H - (c.top + c.height / 2) * dpr, h * dpr, 1);
            gl.uniform1f(uCloudGap, gap * dpr);
            cloudRow.x = c.left; cloudRow.gap = gap; cloudRow.on = true;
        }
        else { gl.uniform4f(uCloud, 0, 0, 0, 0); cloudRow.on = false; }
    }

    // Theme: read the page background so the canvas always matches the CSS.
    function applyTheme() {
        const dark = document.documentElement.dataset.themeResolved === 'dark';
        gl.uniform3fv(uBg, dark ? PALETTE.bgDark : PALETTE.bg);
        gl.uniform1f(uDark, dark ? 1 : 0);
        // The weather only starts from a known theme, so the first paint
        // shows the right sky instead of easing in from the wrong one.
        if (document.documentElement.dataset.themeResolved) {
            skyTarget = dark ? 0 : 1;
            if (sky === null) sky = skyTarget;
        }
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
    let bolt = null, nextBolt = null;
    let prev = null;

    function render(seconds) {
        const dt = prev === null ? 0 : Math.min(seconds - prev, 0.1);
        prev = seconds;

        const t = seconds * 0.035;
        gl.uniform2f(uDrift, Math.cos(t) * 0.8, Math.sin(t * 0.8) * 0.8);
        gl.uniform1f(uTime, seconds % 3600);

        // Lightning every 9-24 s: a hard flash, a dip, then a second flash
        // that fades out.
        // The weather follows the theme: it eases between storm and sun.
        if (sky === null) sky = skyTarget;
        sky += (skyTarget - sky) * (1 - Math.exp(-dt * 2.5));
        gl.uniform1f(uSky, sky);

        if (cloudRow.on && skyTarget === 0) {
            if (nextBolt === null) nextBolt = seconds + 4 + Math.random() * 8;
            if (seconds >= nextBolt) {
                bolt = { t: 0, x: cloudRow.x + (Math.floor(Math.random() * 10) + 0.5) * cloudRow.gap, seed: Math.random() * 40 };
                nextBolt = seconds + 9 + Math.random() * 15;
            }
        }
        let strength = 0;
        if (bolt) {
            bolt.t += dt;
            const t = bolt.t;
            strength = t < 0.07 ? 1 : t < 0.13 ? 0.15 : t < 0.42 ? 0.9 * (1 - (t - 0.13) / 0.29) : 0;
            if (t >= 0.42) bolt = null;
        }
        gl.uniform3f(uBolt, bolt ? bolt.x * dpr : 0, strength, bolt ? bolt.seed : 0);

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

    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); canvas.style.visibility = 'hidden'; });
    canvas.addEventListener('webglcontextrestored', () => { location.reload(); });

    resize();
    measureText();
    // Re-measure after fitToScreen has settled the type size.
    window.addEventListener('load', () => requestAnimationFrame(measureText));
    document.fonts && document.fonts.ready.then(() => requestAnimationFrame(measureText));
    window.addEventListener('resize', () => requestAnimationFrame(measureText));
    document.addEventListener('layoutchange', () => requestAnimationFrame(measureText));

    const still = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (still.matches) {
        render(0);
        document.addEventListener('themechange', () => { sky = skyTarget; render(0); });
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

    document.addEventListener('click', (e) => {
        if (!e.target.closest('#theme-toggle')) return;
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
    // Last resort on a very short screen: scroll rather than cut text off.
    root.classList.toggle('scrolls', tooTall());
}

window.addEventListener('resize', fitToScreen);
window.addEventListener('orientationchange', fitToScreen);
window.addEventListener('load', fitToScreen);
fitToScreen();

// ============================================
// 8-bit dog and its yard
//
// Evergreens are scattered along the bottom of the page, some in front of
// the dog and some behind, so it walks through them. Its house sits in the
// right corner with a water bowl and a food bowl beside it. The dog wanders,
// sits, drinks, eats, and now and then naps inside the house for a few
// seconds. Click (or tap) it to pet it. Its state is kept in sessionStorage
// so it carries on from the same spot when you change pages.
// ============================================

(function initDog() {
    const COLORS = {
        b: '#a66a3a',   // coat
        d: '#6b4222',   // shadow: ear, far legs, tail
        l: '#e2b98a',   // tan: muzzle, belly, paws
        k: '#1b1b1b',   // eye, nose
        c: '#c8453a',   // collar
        p: '#ec8c9c',   // tongue
    };
    // Facing right. Every sprite is 22 x 16 so the paws stay on the floor.
    const BODY = [
        '..............bbbb....',
        '.............bbbbbb...',
        '.............bddbbbbb.',
        '.d...........bddbkbbbk',
        '.d...........bddbbbbl.',
        '.dd..........bbdbbll..',
        '..db........cccccc....',
        '...bbbbbbbbbbbbbbb....',
        '...bbbbbbbbbbbbbbb....',
        '...bbbbbbbbbbbbbb.....',
        '...dbbbbbbbbbbbbb.....',
        '...ddblllllllbbbb.....',
    ];
    const WALK_A = [...BODY,
        '...bb.dd....dd.bb.....',
        '...bb.dd....dd.bb.....',
        '...bb.dd....dd.bb.....',
        '...ll.dd....dd.ll.....'];
    const WALK_B = [...BODY,
        '...bb.dd....dd.bb.....',
        '..bb...dd..dd...bb....',
        '.bb.....dd.dd....bb...',
        '.ll.....dd.dd....ll...'];
    const SIT = [
        '............bbbb......',
        '...........bbbbbb.....',
        '...........bddbbbbb...',
        '...........bddbkbbbk..',
        '...........bddbbbbl...',
        '...........bbdbbll....',
        '..........cccccc......',
        '.........bbbbbbl......',
        '........bbbbbbbl......',
        '.......bbbbbbbll......',
        '......bbbbbbbbll......',
        '.....bbbbbbbbbbl......',
        '.....bbbbbbbb.bb......',
        '..d..dbbbbbbb.bb......',
        '..dd.dbbbbbbb.bb......',
        '...dddlll.lll.ll......',
    ];
    // Tail flicked up for the wag.
    const SIT_WAG = SIT.map((row, y) =>
        y === 11 ? '.d' + row.slice(2) :
        y === 12 ? '.d' + row.slice(2) :
        y === 13 ? '..d..' + row.slice(5) :
        y === 14 ? '...d.' + row.slice(5) :
        y === 15 ? '....dd' + row.slice(6) : row);
    const tongue = (rows) => rows.map((row, y) => y === 6 ? row.slice(0, 16) + 'p' + row.slice(17) : row);
    const SPRITES = {
        walkA: WALK_A, walkB: WALK_B, sit: SIT,
        petA: tongue(SIT), petB: tongue(SIT_WAG),
    };

    // Head down at a bowl.
    const DOWN = [
        '......................',
        '......................',
        '......................',
        '.d....................',
        '.d....................',
        '.dd...................',
        '..db..................',
        '...bbbbbbbbbbbbb......',
        '...bbbbbbbbbbbbbbb....',
        '...bbbbbbbbbbbbbcbb...',
        '...dbbbbbbbbbbbbcddb..',
        '...ddblllllllbbbbddbb.',
        '...bb.dd....dd.bbbkbb.',
        '...bb.dd....dd.bb.bbll',
        '...bb.dd....dd.bb..llk',
        '...ll.dd....dd.ll.....',
    ];
    const DOWN_LAP = DOWN.map((row, y) => y === 15 ? row.slice(0, 20) + 'p.' : row);
    SPRITES.eatA = DOWN;
    SPRITES.eatB = DOWN_LAP;

    const PX = 2, W = 22, H = 16;

    function svg(rows) {
        let rects = '';
        rows.forEach((row, y) => [...row].forEach((c, x) => {
            if (COLORS[c]) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${COLORS[c]}"/>`;
        }));
        return `<svg viewBox="0 0 ${W} ${H}" width="${W * PX}" height="${H * PX}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
    }
    const frames = {};
    for (const k in SPRITES) frames[k] = svg(SPRITES[k]);

    // ---- Yard -------------------------------------------------------------
    const SCENE_COLORS = {
        r: '#c8453a', R: '#8f2f28',               // roof, food bowl
        w: '#d9a066', W: '#b9834d', k: '#2a1a10', // walls, planks, doorway
        g: '#3f8a4a', G: '#2b6238',               // needles
        t: '#7a4e2a', T: '#5b3819',               // trunk
        a: '#5aa9e6', m: '#9aa3ad',               // water, metal bowl
        f: '#8a5a2b',                             // kibble
        b: '#a8473c', B: '#7e3029',               // chimney brick
        y: '#ffd84d',                             // lit windows, flame core
        A: '#9fd0ff',                             // pond glints
        o: '#f2762e',                             // flame
        H: '#3b2a1a', s: '#f0c8a0', p: '#b23a34', n: '#2f4f8f',   // hat, skin, shirt, jeans
        d: '#7a4e2a', l: '#ffffff',               // fishing rod, line
        S: '#4a5d78',                             // shark fin
    };
    const HOUSE = [
        '.........rr.........',
        '........rrrr........',
        '.......rrrrrr.......',
        '......rrrrrrrr......',
        '.....rrrrrrrrrr.....',
        '....rrrrrrrrrrrr....',
        '...rrrrrrrrrrrrrr...',
        '..RRRRRRRRRRRRRRRR..',
        '...wwwwwwwwwwwwww...',
        '...wwwwwkkkkwwwww...',
        '...wwwwkkkkkkwwww...',
        '...WWWWkkkkkkWWWW...',
        '...wwwwkkkkkkwwww...',
        '...wwwwkkkkkkwwww...',
        '...WWWWkkkkkkWWWW...',
        '...wwwwkkkkkkwwww...',
    ];
    const PINE = [
        '.....gg.....',
        '....gggG....',
        '...ggggGG...',
        '..gggggGGG..',
        '.ggggggGGGG.',
        '....gggG....',
        '...ggggGG...',
        '..gggggGGG..',
        '.ggggggGGGG.',
        'ggggggggGGGG',
        '...ggggGG...',
        '..gggggGGG..',
        '.ggggggGGGG.',
        'ggggggggGGGG',
        'ggggggggGGGG',
        'ggggggggGGGG',
        '.....tT.....',
        '.....tT.....',
        '.....tT.....',
        '.....tT.....',
    ];
    // Invisible anchor for the rain cloud. The backdrop shader reads its box
    // and draws the cloud and the rain out of grid squares; CSS decides where
    // it sits and whether it shows at all.
    const cloud = document.createElement('div');
    cloud.className = 's-cloud';
    cloud.setAttribute('aria-hidden', 'true');
    document.body.appendChild(cloud);

    // Cabin, pond, campfire and the person who lives here.
    const CABIN = [
        '.................bB.....',
        '.................bB.....',
        '......RrrrrrrrrrrRB.....',
        '.....RrrrrrrrrrrrrR.....',
        '....RrrrrrrrrrrrrrrR....',
        '...RrrrrrrrrrrrrrrrrR...',
        '..RrrrrrrrrrrrrrrrrrrR..',
        '.RRRRRRRRRRRRRRRRRRRRRR.',
        '..wwwwwwwwwwwwwwwwwwww..',
        '..WWWWWWWWWWWWWWWWWWWW..',
        '..wwyyyywwwwwwwwyyyyww..',
        '..WWyyyyWWWWWWWWyyyyWW..',
        '..wwyyyywwkkkkwwyyyyww..',
        '..WWyyyyWWkkkkWWyyyyWW..',
        '..wwwwwwwwkkkkwwwwwwww..',
        '..WWWWWWWWkkkkWWWWWWWW..',
        '..wwwwwwwwkkkkwwwwwwww..',
        '..WWWWWWWWkkkkWWWWWWWW..',
    ];
    // The pond is cut into the ground: its surface is level with the grass
    // and it bowls down into the dirt.
    const POND = [
        'aaAAaaaaaaaaaaaaAAAaaaaaaa',
        '.aaaaaaaaaaaaaaaaaaaaaaaa.',
        '...aaaaaaaaaaaaaaaaaaaa...',
    ];
    const JUMPER = ['.oo..o', 'oooyoo', '.oo..o'];              // a fish, mid-leap
    const FIN = ['...S.', '..SS.', '.SSS.', 'SSSSS'];            // something bigger
    const FIRE_A = [
        '....o.....',
        '...oo.....',
        '...oyo....',
        '..ooyoo...',
        '..oyyyo...',
        '..oyyyo...',
        '.tTtTtTt..',
        'tTt...tTt.',
    ];
    const FIRE_B = [
        '.....o....',
        '....oo....',
        '...oyo....',
        '..ooyo....',
        '..oyyyo...',
        '.ooyyyo...',
        '.tTtTtTt..',
        'tTt...tTt.',
    ];
    // The person. Every pose is 16 x 14 with the body in the left half, so
    // tools held out in front (rod, bucket) have room.
    const MAN_TOP = [
        '..HHHH..........',
        '.HHHHHH.........',
        '..ssss..........',
        '..sssk..........',
        '..ssss..........',
        '.pppppp.........',
        '.pppppp.........',
        'spppppps........',
        '.pppppp.........',
        '..nnnn..........',
        '..nnnn..........',
    ];
    const LEGS_A = ['..n..n..........', '..n..n..........', '..k..k..........'];
    const LEGS_B = ['..n..n..........', '.n....n.........', '.k....k.........'];
    const put = (rows, marks) => {
        const g = rows.map(r => [...r]);
        for (const [x, y, ch] of marks) g[y][x] = ch;
        return g.map(r => r.join(''));
    };
    const MAN_A = [...MAN_TOP, ...LEGS_A];
    const MAN_B = [...MAN_TOP, ...LEGS_B];
    const ROD = [[8, 7, 's'], [9, 6, 'd'], [10, 5, 'd'], [11, 4, 'd'], [12, 3, 'd'], [13, 2, 'd']];
    const lineTo = (y1) => Array.from({ length: y1 - 2 }, (_, i) => [13, 3 + i, 'l']);
    const MAN_FISH = put(MAN_A, [...ROD, ...lineTo(13)]);
    // Fish on the line: orange body, tail up.
    const MAN_CATCH = put(MAN_A, [...ROD, ...lineTo(5),
        [13, 6, 'o'], [12, 7, 'o'], [13, 7, 'o'], [14, 7, 'o'], [12, 8, 'o'], [13, 8, 'y'], [14, 8, 'o'], [13, 9, 'o'], [12, 10, 'o'], [14, 10, 'o']]);
    // Arm out and down with a bucket: filling bowls.
    const MAN_POUR = put(MAN_A, [[8, 8, 's'], [9, 9, 's'], [9, 10, 'm'], [10, 10, 'm'], [11, 10, 'm'], [9, 11, 'm'], [10, 11, 'a'], [11, 11, 'm'], [10, 12, 'a']]);
    // Arm out with a lit match: lighting the fire.
    const MAN_LIGHT = put(MAN_A, [[8, 8, 's'], [9, 9, 's'], [10, 10, 'd'], [11, 11, 'y']]);
    // Sitting in the camp chair with a marshmallow on a stick: held over the
    // fire, then brought up for a bite.
    const MAN_SEAT = [
        '................',
        '................',
        ...MAN_TOP.slice(0, 9),
        '..nnnnnn........',
        '......nn........',
        '......kk........',
    ];
    const MAN_ROAST = put(MAN_SEAT, [[8, 9, 's'], [9, 9, 'd'], [10, 8, 'd'], [11, 8, 'd'], [12, 7, 'd'], [13, 7, 'd'], [14, 6, 'l'], [14, 7, 'l'], [15, 6, 'l'], [15, 7, 'l']]);
    const MAN_BITE = put(MAN_SEAT, [[8, 8, 's'], [8, 7, 'd'], [8, 6, 'd'], [7, 5, 'l'], [8, 5, 'l']]);
    const CHAIR = ['T.....', 'T.....', 'T.....', 'T.....', 'T.....', 'Ttttt.', 'T...T.', 'T...T.'];
    const FIRE_OFF = ['..........', '..........', '..........', '..........', '..........', '..........', '.tTtTtTt..', 'tTt...tTt.'];
    const WATER_E = ['........', '.kkkkkk.', 'mmmmmmmm', '.mmmmmm.'];
    const FOOD_E  = ['........', '.kkkkkk.', 'rrrrrrrr', '.rrrrrr.'];
    const WATER = ['........', '.aaaaaa.', 'mmmmmmmm', '.mmmmmm.'];
    const FOOD  = ['..ffff..', '.ffffff.', 'rrrrrrrr', '.rrrrrr.'];

    function sceneSvg(rows, k) {
        const w = rows[0].length, h = rows.length;
        let rects = '';
        rows.forEach((row, y) => [...row].forEach((ch, x) => {
            if (SCENE_COLORS[ch]) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${SCENE_COLORS[ch]}"/>`;
        }));
        return `<svg viewBox="0 0 ${w} ${h}" style="width:calc(${w * k} * var(--spx));height:calc(${h * k} * var(--spx))" shape-rendering="crispEdges">${rects}</svg>`;
    }

    // Christmas lights: little LEDs strung across a pine's needles, each with
    // its own colour and blink timing.
    const LED = ['#ff4d4d', '#ffd84d', '#4da6ff', '#ff7ad9', '#ffffff', '#5dff8f'];
    function pineSvg(k, seed) {
        const w = PINE[0].length, h = PINE.length;
        let rects = '', leds = '', count = 0;
        PINE.forEach((row, y) => [...row].forEach((ch, x) => {
            if (!SCENE_COLORS[ch]) return;
            rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${SCENE_COLORS[ch]}"/>`;
            if ((ch === 'g' || ch === 'G') && y % 2 === 1 && (x * 3 + y * 2 + seed) % 7 === 0) {
                const c = LED[(count + seed) % LED.length];
                const delay = (((count * 37 + seed * 53) % 16) / 10).toFixed(1);
                leds += `<rect class="led" x="${x}" y="${y}" width="1" height="1" style="fill:${c};animation-delay:-${delay}s"/>`;
                count++;
            }
        }));
        return `<svg viewBox="0 0 ${w} ${h}" style="width:calc(${w * k} * var(--spx));height:calc(${h * k} * var(--spx))" shape-rendering="crispEdges">${rects}${leds}</svg>`;
    }

    const back = document.createElement('div');
    const front = document.createElement('div');
    back.className = 'scene scene-back';
    front.className = 'scene scene-front';
    back.setAttribute('aria-hidden', 'true');
    front.setAttribute('aria-hidden', 'true');
    const el = (cls, html, parent) => {
        const d = document.createElement('div');
        d.className = cls; d.innerHTML = html; parent.appendChild(d); return d;
    };

    // Evergreens fill the ground between the pond on the left and the
    // doghouse on the right (CSS reserves those ends). --t is each tree's
    // position along that stretch. Every third one stands in front of the
    // dog, and phones keep one in three so the yard isn't crowded.
    const SIZES = [1, 0.67, 1.33, 0.67, 1, 1.33];
    const N_TREES = 16;
    for (let i = 0; i < N_TREES; i++) {
        const jitter = ((i * 7919) % 13) / 13 - 0.5;                 // steady pseudo-random
        const t = (i + 0.5 + jitter * 0.7) / N_TREES;
        // The tallest pines only grow toward the right, clear of the footer.
        const k = Math.min(SIZES[i % SIZES.length], t < 0.45 ? 1 : 1.33);
        const tree = el('s-tree s-spread' + (i % 3 === 0 ? '' : ' m-hide'), pineSvg(k, i * 5 + 1), i % 3 === 1 ? front : back);
        tree.style.setProperty('--t', t.toFixed(3));
    }

    const smoke = '<span class="smoke"><i></i><i></i><i></i></span>';
    const cabin = el('s-cabin', sceneSvg(CABIN, 1) + smoke, back);
    const pond = el('s-pond', sceneSvg(POND, 1), back);
    // A good-sized campfire just past the pond, with a chair pulled up to it.
    const FIRE_K = 5 / 3;
    const chair = el('s-chair', sceneSvg(CHAIR, 1), back);
    const fire = el('s-fire lit', '<span class="logs">' + sceneSvg(FIRE_OFF, FIRE_K) + '</span><span class="flame f-a">' + sceneSvg(FIRE_A, FIRE_K) + '</span><span class="flame f-b">' + sceneSvg(FIRE_B, FIRE_K) + '</span>' + smoke, back);
    const man = el('s-man', '', back);
    const manFrames = { a: sceneSvg(MAN_A, 1), b: sceneSvg(MAN_B, 1), fish: sceneSvg(MAN_FISH, 1),
        catch: sceneSvg(MAN_CATCH, 1), pour: sceneSvg(MAN_POUR, 1), light: sceneSvg(MAN_LIGHT, 1),
        roast: sceneSvg(MAN_ROAST, 1), bite: sceneSvg(MAN_BITE, 1) };
    const house = el('s-house', sceneSvg(HOUSE, 1) + '<span class="zs"><i>z</i><i>z</i><i>z</i></span>', back);
    const bowl = (full, empty) => '<span class="b-full">' + sceneSvg(full, 1) + '</span><span class="b-empty">' + sceneSvg(empty, 1) + '</span>';
    const water = el('s-water', bowl(WATER, WATER_E), back);
    const food = el('s-food', bowl(FOOD, FOOD_E), back);
    const isEmpty = (b) => b.classList.contains('empty');
    document.body.appendChild(back);

    const dog = document.createElement('button');
    dog.type = 'button';
    dog.className = 'dog';
    dog.setAttribute('aria-label', 'Pet the dog');
    const body = document.createElement('div');
    body.className = 'dog-body';
    dog.appendChild(body);
    document.body.appendChild(dog);
    document.body.appendChild(front);

    // ---- State, restored across pages ------------------------------------
    const KEY = 'dog';
    const maxX = () => Math.max(0, window.innerWidth - W * PX);
    let st = null;
    try { st = JSON.parse(sessionStorage.getItem(KEY)); } catch (e) {}
    let x = st && typeof st.x === 'number' ? Math.min(st.x, maxX()) : Math.random() * maxX() * 0.6;
    let dir = st && (st.dir === 1 || st.dir === -1) ? st.dir : 1;
    let state = st && ['walk', 'sit', 'sleep'].includes(st.state) ? st.state : 'walk';
    let stateLeft = st && st.stateLeft > 0 ? st.stateLeft : 3 + Math.random() * 3;
    let goal = null;                     // { kind: 'drink' | 'eat' | 'sleep' }

    function save() {
        const keep = ['walk', 'sit', 'sleep'].includes(state) ? state : 'sit';
        try { sessionStorage.setItem(KEY, JSON.stringify({ x, dir, state: keep, stateLeft })); } catch (e) {}
    }
    window.addEventListener('pagehide', save);
    setInterval(save, 500);

    function setAsleep(on) {
        dog.classList.toggle('away', on);
        house.classList.toggle('sleeping', on);
    }
    if (state === 'sleep') setAsleep(true);

    let frame = 'sit', shown = null;
    let lift = 0;                        // px above the ground (drag / fall)
    function draw() {
        if (shown !== frame) { body.innerHTML = frames[frame]; shown = frame; }
        dog.style.transform = `translate(${x}px, ${-lift}px)`;
        body.style.transform = `scaleX(${dir})`;
    }

    // Where the dog has to stand for each errand. It comes at the bowls from
    // the right, facing left, so it isn't standing inside its own house.
    function goalX(kind) {
        if (kind === 'sleep') {
            const r = house.getBoundingClientRect();
            return r.left + r.width / 2 - (W * PX) / 2;
        }
        if (kind === 'visit') {
            // By the fire the dog sits behind the chair; at the pond, beside the person.
            const atFire = mState === 'chill' || mState === 'light' || (mState === 'go' && (mTask === 'fire' || mTask === 'sit'));
            const anchor = atFire ? chair.getBoundingClientRect().left : mx;
            return anchor - W * PX - PX;
        }
        const r = (kind === 'drink' ? water : food).getBoundingClientRect();
        return r.left + r.width / 2 - 2 * PX;                   // nose over the bowl
    }

    // ---- Petting ------------------------------------------------------------
    function heart() {
        const h = document.createElement('span');
        h.className = 'dog-heart';
        h.textContent = '♥';
        h.style.left = (14 + Math.random() * 20) + 'px';
        h.style.animationDuration = (0.9 + Math.random() * 0.5) + 's';
        dog.appendChild(h);
        h.addEventListener('animationend', () => h.remove());
    }

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let heartClock = 0;
    let justDragged = false;
    dog.addEventListener('click', () => {
        if (justDragged) { justDragged = false; return; }
        if (state === 'sleep' || state === 'drag' || state === 'fall') return;
        state = 'pet'; goal = null;
        stateLeft = 2.6;
        heartClock = 0;
        heart();
        if (still) { frame = 'petA'; draw(); setTimeout(() => { state = 'sit'; frame = 'sit'; draw(); }, 1500); }
    });

    if (still) { setAsleep(false); state = 'sit'; frame = 'sit'; draw(); return; }

    // ---- Drag and drop ---------------------------------------------------------
    // Press and move to pick the dog up; let go and it drops back to the
    // ground. A press without movement still counts as a pet.
    let grab = null, vy = 0;
    dog.addEventListener('pointerdown', (e) => {
        if (state === 'sleep' || (e.pointerType === 'mouse' && e.button !== 0)) return;
        const r = dog.getBoundingClientRect();
        grab = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: r.bottom - e.clientY, moved: false };
        try { dog.setPointerCapture(e.pointerId); } catch (err) {}
    });
    dog.addEventListener('pointermove', (e) => {
        if (!grab || e.pointerId !== grab.id) return;
        if (!grab.moved && Math.hypot(e.clientX - grab.sx, e.clientY - grab.sy) < 5) return;
        if (!grab.moved) {
            grab.moved = true;
            state = 'drag'; goal = null; stateLeft = 1e9;
            dog.classList.add('held');
        }
        const ground = window.innerHeight - 10;
        const nx = e.clientX - grab.ox;
        if (Math.abs(nx - x) > 1) dir = nx > x ? 1 : -1;
        x = Math.max(0, Math.min(maxX(), nx));
        lift = Math.max(0, Math.min(ground - H * PX, ground - e.clientY - grab.oy));
    });
    function release(e) {
        if (!grab || e.pointerId !== grab.id) return;
        if (grab.moved) {
            justDragged = true;
            setTimeout(() => { justDragged = false; }, 50);
            state = 'fall'; vy = 0; stateLeft = 1e9;
        }
        grab = null;
    }
    dog.addEventListener('pointerup', release);
    dog.addEventListener('pointercancel', release);

    // ---- The person ---------------------------------------------------------------
    // Lives in the cabin and does the chores: refills the dog's bowls when
    // they're empty, lights the campfire when it has burned out and sits by
    // it for a while, and goes fishing at the pond (sometimes landing one).
    // Between jobs they go back inside.
    const MAN_SPEED = 34;                // px per second, strolling
    const MAN_JOG = 120;                 // px per second, on long trips
    let jogging = false;
    let mState = 'inside', mTask = null, mLeft = 1 + Math.random() * 2, mx = 0, mShown = null;
    let fireLeft = 0;
    let mLift = 0, mVy = 0;              // picked up / falling
    fire.classList.remove('lit');        // starts cold; someone has to light it

    function manSpots() {
        const c = cabin.getBoundingClientRect();
        const unit = c.width / 24;                       // one sprite pixel
        const p = pond.getBoundingClientRect(), w = water.getBoundingClientRect(), f = fire.getBoundingClientRect();
        return {
            door: c.left + c.width / 2 - 4 * unit,
            fish: p.width ? p.left - 10 * unit : null,   // no pond on small screens
            fill: w.left - 10 * unit,
            fire: f.left - 13 * unit,                    // seated in the chair, stick over the fire
        };
    }
    function manDraw(frameKey, visible, flip) {
        if (mShown !== frameKey) { man.innerHTML = manFrames[frameKey]; mShown = frameKey; }
        man.style.visibility = visible ? 'visible' : 'hidden';
        man.style.transform = `translate(${mx}px, ${-mLift}px)`;
        man.firstChild.style.transform = flip ? 'scaleX(-1)' : '';
    }
    function chooseTask(spots) {
        if ((isEmpty(water) || isEmpty(food)) && Math.random() < 0.85) return 'fill';
        if (!fire.classList.contains('lit') && Math.random() < 0.75) return 'fire';
        if (fire.classList.contains('lit') && Math.random() < 0.4) return 'sit';     // back for another s'more
        if (spots.fish !== null && Math.random() < 0.8) return 'fish';
        return null;                                      // nothing to do: stay in
    }
    // After a job: sometimes straight on to the next one, otherwise home.
    function manNext(spots) {
        const next = Math.random() < 0.8 ? chooseTask(spots) : null;
        if (next) { mTask = next; mState = 'go'; } else { mTask = null; mState = 'home'; }
    }
    // Pond life: fish leap out every few seconds, and once in a while a fin
    // cruises across the surface.
    let nextJump = 3 + Math.random() * 4, nextFin = 18 + Math.random() * 20;
    function pondLife(dt) {
        if (!pond.getBoundingClientRect().width) return;
        nextJump -= dt; nextFin -= dt;
        const spawn = (cls, html) => {
            const e = document.createElement('span');
            e.className = cls; e.innerHTML = html;
            pond.appendChild(e);
            e.addEventListener('animationend', () => e.remove());
            return e;
        };
        if (nextJump <= 0) {
            nextJump = 4 + Math.random() * 7;
            const f = spawn('jumper' + (Math.random() < 0.5 ? ' flip' : ''), sceneSvg(JUMPER, 1));
            f.style.left = (15 + Math.random() * 60) + '%';
        }
        if (nextFin <= 0) {
            nextFin = 25 + Math.random() * 30;
            spawn('fin', sceneSvg(FIN, 1));
        }
    }

    function manTick(dt, clock) {
        const spots = manSpots();
        mLeft -= dt;
        pondLife(dt);

        if (fire.classList.contains('lit')) {
            fireLeft -= dt;
            if (fireLeft <= 0) fire.classList.remove('lit');
        }

        const stride = Math.floor(clock / 0.2) % 2 ? 'b' : 'a';
        if (mState === 'held') {
            manDraw(Math.floor(clock / 0.1) % 2 ? 'b' : 'a', true, false);     // legs kicking
        } else if (mState === 'drop') {
            mVy += 1800 * dt;
            mLift -= mVy * dt;
            manDraw('a', true, false);
            if (mLift <= 0) {
                mLift = 0; man.classList.remove('held');
                mTask = chooseTask(spots);
                mState = mTask ? 'go' : 'home';
            }
        } else if (mState === 'inside') {
            mx = spots.door;
            manDraw('a', false, false);
            if (mLeft <= 0) {
                mTask = chooseTask(spots);
                if (mTask) mState = 'go'; else mLeft = 1.5 + Math.random() * 2;
            }
        } else if (mState === 'go' || mState === 'home') {
            const tx = mState === 'home' ? spots.door : spots[mTask === 'sit' ? 'fire' : mTask];
            const dx = tx - mx;
            if (Math.abs(dx) < 1.5) {
                mx = tx;
                if (mState === 'home') { mState = 'inside'; mLeft = 2 + Math.random() * 3; }
                else if (mTask === 'fish') { mState = 'fish'; mLeft = 6 + Math.random() * 5; }
                else if (mTask === 'fill') { mState = 'pour'; mLeft = 2.4; }
                else if (mTask === 'sit') { mState = 'chill'; mLeft = 9 + Math.random() * 6; }
                else { mState = 'light'; mLeft = 2; }
            } else {
                // Long hauls (the campfire is a good way off) are jogged.
                const jog = Math.abs(dx) > 150 || jogging;
                jogging = jog && Math.abs(dx) > 4;
                mx += Math.sign(dx) * Math.min((jog ? MAN_JOG : MAN_SPEED) * dt, Math.abs(dx));
                manDraw(jog ? (Math.floor(clock / 0.11) % 2 ? 'b' : 'a') : stride, true, dx < 0);
            }
        } else if (mState === 'fish') {
            manDraw('fish', true, false);
            if (mLeft <= 0) {
                if (Math.random() < 0.85) { mState = 'catch'; mLeft = 2.6; } else manNext(spots);
            }
        } else if (mState === 'catch') {
            manDraw('catch', true, false);
            if (mLeft <= 0) manNext(spots);
        } else if (mState === 'pour') {
            manDraw('pour', true, false);
            if (mLeft <= 0) {
                water.classList.remove('empty');
                food.classList.remove('empty');
                manNext(spots);
            }
        } else if (mState === 'light') {
            manDraw('light', true, false);
            if (mLeft <= 0) {
                fire.classList.add('lit');
                fireLeft = 25 + Math.random() * 15;
                mState = 'chill'; mLeft = 10 + Math.random() * 6;
            }
        } else if (mState === 'chill') {
            // Roast for a few seconds, take a bite, repeat.
            manDraw(clock % 4.5 < 3.2 ? 'roast' : 'bite', true, false);
            if (mLeft <= 0) manNext(spots);
        }
    }

    // ---- Picking the person up ----------------------------------------------------
    let mGrab = null;
    man.addEventListener('pointerdown', (e) => {
        if (mState === 'inside' || (e.pointerType === 'mouse' && e.button !== 0)) return;
        const r = man.getBoundingClientRect();
        mGrab = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: r.bottom - e.clientY, moved: false };
        try { man.setPointerCapture(e.pointerId); } catch (err) {}
    });
    man.addEventListener('pointermove', (e) => {
        if (!mGrab || e.pointerId !== mGrab.id) return;
        if (!mGrab.moved && Math.hypot(e.clientX - mGrab.sx, e.clientY - mGrab.sy) < 5) return;
        if (!mGrab.moved) { mGrab.moved = true; mState = 'held'; mTask = null; jogging = false; man.classList.add('held'); }
        const ground = window.innerHeight - 10;
        mx = Math.max(0, Math.min(window.innerWidth - 24, e.clientX - mGrab.ox));
        mLift = Math.max(0, ground - e.clientY - mGrab.oy);
    });
    const mRelease = (e) => {
        if (!mGrab || e.pointerId !== mGrab.id) return;
        if (mGrab.moved) { mState = 'drop'; mVy = 0; }
        mGrab = null;
    };
    man.addEventListener('pointerup', mRelease);
    man.addEventListener('pointercancel', mRelease);

    // ---- Click things to make them happen -----------------------------------------
    // Campfire: the person comes over (lighting it first if it's out) and the
    // dog joins. Pond: go fishing. Bowls: refill if empty, otherwise the dog
    // comes to eat or drink. Doghouse: nap time. Cabin: the person heads home.
    const manFree = () => mState !== 'held' && mState !== 'drop';
    const dogFree = () => !['drag', 'fall', 'sleep'].includes(state);
    const sendMan = (task) => { if (manFree()) { mTask = task; mState = task ? 'go' : 'home'; } };
    const sendDog = (kind) => { if (dogFree()) { state = 'goto'; goal = { kind }; stateLeft = 60; } };

    fire.addEventListener('click', () => {
        sendMan(fire.classList.contains('lit') ? 'sit' : 'fire');
        sendDog('visit');
    });
    chair.addEventListener('click', () => fire.click());
    pond.addEventListener('click', () => { if (manSpots().fish !== null) { sendMan('fish'); sendDog('visit'); } });
    for (const [b, kind] of [[water, 'drink'], [food, 'eat']]) {
        b.addEventListener('click', () => { if (isEmpty(b)) sendMan('fill'); else sendDog(kind); });
    }
    house.addEventListener('click', () => sendDog('sleep'));
    cabin.addEventListener('click', () => sendMan(null));

    // ---- Loop -----------------------------------------------------------------
    const SPEED = 44;                    // px per second

    const manIsSettled = () => ['fish', 'catch', 'chill', 'light'].includes(mState) ||
        (mState === 'go' && (mTask === 'fire' || mTask === 'sit' || mTask === 'fish'));

    function pickNext() {
        const r = Math.random();
        goal = null;
        // If the person is out fishing or by the fire, often go keep them company.
        if (manIsSettled() && r < 0.75) { state = 'goto'; goal = { kind: 'visit' }; stateLeft = 60; return; }
        let kind = r < 0.40 ? 'walk' : r < 0.46 ? 'sit' : r < 0.66 ? 'drink' : r < 0.86 ? 'eat' : 'sleep';
        if ((kind === 'drink' && isEmpty(water)) || (kind === 'eat' && isEmpty(food))) kind = 'walk';
        if (kind === 'walk') { state = 'walk'; stateLeft = 3 + Math.random() * 5; if (Math.random() < 0.35) dir = -dir; }
        else if (kind === 'sit') { state = 'sit'; stateLeft = 1.5 + Math.random() * 2; }
        else { state = 'goto'; goal = { kind }; stateLeft = 60; }
    }

    let prev = null, clock = 0;
    function tick(now) {
        const dt = prev === null ? 0 : Math.min((now - prev) / 1000, 0.1);
        prev = now;
        clock += dt;
        stateLeft -= dt;

        if (state === 'goto') {
            const tx = Math.max(0, Math.min(maxX(), goalX(goal.kind)));
            const dx = tx - x;
            if (Math.abs(dx) < 2) {
                x = tx;
                if (goal.kind === 'sleep') { state = 'sleep'; stateLeft = 5 + Math.random() * 3; setAsleep(true); }
                else if (goal.kind === 'visit') { state = 'visit'; stateLeft = 8 + Math.random() * 8; dir = 1; }
                else { state = goal.kind; stateLeft = 3 + Math.random() * 1.5; dir = -1; }
            } else {
                dir = dx > 0 ? 1 : -1;
                x += dir * Math.min(SPEED * dt, Math.abs(dx));
                frame = Math.floor(clock / 0.16) % 2 ? 'walkB' : 'walkA';
            }
        } else if (stateLeft <= 0) {
            if (state === 'sleep') { setAsleep(false); dir = -1; state = 'sit'; stateLeft = 1.5; }
            else if (state === 'pet' || state === 'eat' || state === 'drink') {
                // An emptied bowl stays empty until the person refills it.
                if (state === 'eat') food.classList.add('empty');
                if (state === 'drink') water.classList.add('empty');
                state = 'sit'; stateLeft = 1.5 + Math.random() * 2;
            }
            else pickNext();
        }

        // Keeping the person company ends when they pack up; a visit that's
        // still on its way is called off too.
        if ((state === 'visit' || (state === 'goto' && goal && goal.kind === 'visit')) && !manIsSettled()) {
            state = 'sit'; goal = null; stateLeft = 1 + Math.random() * 2;
        }

        if (state === 'drag') {
            frame = Math.floor(clock / 0.1) % 2 ? 'walkB' : 'walkA';   // paddling legs
        } else if (state === 'fall') {
            vy += 1800 * dt;
            lift -= vy * dt;
            frame = 'walkA';
            if (lift <= 0) { lift = 0; dog.classList.remove('held'); state = 'sit'; stateLeft = 1.5 + Math.random() * 2; }
        } else if (state === 'walk') {
            x += dir * SPEED * dt;
            if (x <= 0) { x = 0; dir = 1; }
            if (x >= maxX()) { x = maxX(); dir = -1; }
            frame = Math.floor(clock / 0.16) % 2 ? 'walkB' : 'walkA';
        } else if (state === 'pet') {
            frame = Math.floor(clock / 0.12) % 2 ? 'petB' : 'petA';
            heartClock += dt;
            if (heartClock > 0.35) { heartClock = 0; heart(); }
        } else if (state === 'eat' || state === 'drink') {
            frame = Math.floor(clock / 0.22) % 2 ? 'eatB' : 'eatA';
        } else if (state === 'visit') {
            frame = mState === 'chill' && clock % 4.5 > 3.2 ? 'petA' : 'sit';
        } else if (state === 'sit' || state === 'sleep') {
            frame = 'sit';
        }
        draw();
        manTick(dt, clock);
        requestAnimationFrame(tick);
    }
    draw();
    requestAnimationFrame(tick);
})();

// ============================================
// Song carousel
//
// Native horizontal scroll with snap, so trackpads and touch just work.
// On top: arrow buttons, click-and-drag with a mouse, and a vertical mouse
// wheel turned into sideways scrolling while the pointer is over it.
// ============================================

function initCarousel() {
    const track = document.querySelector('.songs');
    if (!track) return;
    const prev = document.querySelector('.car-prev');
    const next = document.querySelector('.car-next');

    const step = () => {
        const card = track.querySelector('.card');
        const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
        return card ? (card.offsetWidth + gap) * 2 : track.clientWidth * 0.8;
    };

    function update() {
        const max = track.scrollWidth - track.clientWidth - 2;
        if (prev) prev.disabled = track.scrollLeft <= 2;
        if (next) next.disabled = track.scrollLeft >= max;
        track.classList.toggle('at-end', track.scrollLeft >= max);
    }

    prev && prev.addEventListener('click', () => track.scrollBy({ left: -step() }));
    next && next.addEventListener('click', () => track.scrollBy({ left: step() }));
    track.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    window.addEventListener('load', update);
    update();

    track.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            track.scrollLeft += e.deltaY;
            e.preventDefault();
        }
    }, { passive: false });

    // Mouse drag; a drag shouldn't count as a click on the card's link.
    let down = null, moved = false;
    track.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        down = { x: e.clientX, left: track.scrollLeft };
        moved = false;
    });
    window.addEventListener('pointermove', (e) => {
        if (!down) return;
        const dx = e.clientX - down.x;
        if (!moved && Math.abs(dx) > 4) { moved = true; track.classList.add('dragging'); }
        if (moved) track.scrollLeft = down.left - dx;
    });
    window.addEventListener('pointerup', () => {
        if (!down) return;
        down = null;
        if (moved) {
            track.classList.remove('dragging');
            // let snap settle on the nearest card
            const s = step() / 2;
            track.scrollTo({ left: Math.round(track.scrollLeft / s) * s, behavior: 'smooth' });
        }
    });
    track.addEventListener('click', (e) => {
        if (moved) { e.preventDefault(); moved = false; }
    }, true);
}
initCarousel();

// ============================================
// Page changes without a reload
//
// Moving between the home page and "Quotes and stuff" swaps just the text
// column: the new page is fetched, its <main> replaces the current one with
// a short fade, and the address bar and Back button are kept in step. The
// backdrop, the yard, the dog and the person never restart. If anything goes
// wrong it falls back to an ordinary page load.
// ============================================

(function initRouter() {
    const isPage = (path) => /(\/|\/index\.html|\/quotes\.html|\/quotes)$/.test(path);
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    let busy = false;

    async function go(url, push) {
        if (busy) return;
        busy = true;
        const shell = document.querySelector('main.shell');
        try {
            shell.classList.add('leaving');
            const [res] = await Promise.all([fetch(url), wait(170)]);
            if (!res.ok) throw new Error(res.status);
            const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
            const next = doc.querySelector('main.shell');
            if (!next) throw new Error('no main');
            shell.className = next.className + ' leaving';
            shell.innerHTML = next.innerHTML;
            document.title = doc.title;
            if (push) history.pushState({}, '', url);
            resolveTheme();          // relabel the Dark / Light toggle
            fitToScreen();
            initCarousel();
            document.dispatchEvent(new Event('layoutchange'));
            requestAnimationFrame(() => shell.classList.remove('leaving'));
        } catch (e) {
            location.href = url;
        }
        busy = false;
    }

    document.addEventListener('click', (e) => {
        const a = e.target.closest('a');
        if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        const u = new URL(a.href, location.href);
        if (u.origin !== location.origin || !isPage(u.pathname) || location.protocol === 'file:') return;
        e.preventDefault();
        if (u.pathname !== location.pathname) go(u.pathname, true);
    });

    window.addEventListener('popstate', () => go(location.pathname, false));
})();
