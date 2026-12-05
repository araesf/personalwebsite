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
