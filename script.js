(() => {
  'use strict';

  const themeRoot = document.documentElement;
  const themeToggle = document.getElementById('theme-toggle');
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    themeRoot.dataset.theme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14181c' : '#ffffff');
    if (!themeToggle) return;
    themeToggle.setAttribute('aria-pressed', dark ? 'true' : 'false');
    themeToggle.setAttribute('aria-label', dark ? 'Switch to day mode' : 'Switch to night mode');
  };
  applyTheme(themeRoot.dataset.theme === 'dark' ? 'dark' : 'light');
  themeToggle?.addEventListener('click', () => {
    const next = themeRoot.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('bayesbench-theme', next); } catch (e) {}
    applyTheme(next);
  });

  const copyCite = document.getElementById('copy-cite');
  const bibtex = document.getElementById('bibtex');
  copyCite?.addEventListener('click', async () => {
    const text = bibtex?.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    copyCite.classList.add('copied');
    copyCite.setAttribute('aria-label', 'Copied BibTeX');
    window.setTimeout(() => {
      copyCite.classList.remove('copied');
      copyCite.setAttribute('aria-label', 'Copy BibTeX');
    }, 1600);
  });

  const NS = 'http://www.w3.org/2000/svg';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  /* Run a looping animation only while its figure is on screen. The loop
   * starts from the beginning each time the figure scrolls into view, keeps
   * replaying while it stays visible, and pauses once it scrolls away. */
  const playWhenVisible = (target, render, duration) => {
    let playhead = 0;
    let lastTimestamp = 0;
    let frame = 0;

    const tick = (now) => {
      const dt = Math.min(0.05, (now - lastTimestamp) / 1000);
      lastTimestamp = now;
      playhead = (playhead + dt) % duration;
      render(playhead);
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (frame) return;
      playhead = 0;
      lastTimestamp = performance.now();
      render(0);
      frame = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
    };

    render(0);
    if (!('IntersectionObserver' in window)) {
      start();
      return;
    }
    new IntersectionObserver((entries) => {
      entries.forEach((entry) => (entry.isIntersecting ? start() : stop()));
    }, { threshold: 0.3 }).observe(target);
  };

  const el = (tag, attrs, parent) => {
    const element = document.createElementNS(NS, tag);
    if (attrs) {
      for (const key in attrs) {
        element.setAttribute(key, attrs[key]);
      }
    }
    if (parent) parent.appendChild(element);
    return element;
  };

  /* ------------------------------------------------------------------------
   * Pure Native SVG Math & Mixed-Text Renderer (ZERO <foreignObject>)
   * Uses MathJax v4 tex2svg() vector <path> groups + native SVG <text>,
   * eliminating WebKit Bug #23113 (<foreignObject> scaling/opacity detachment).
   * ------------------------------------------------------------------------ */
  const parseRichTokens = (str) => {
    const tokens = [];
    let bold = false;
    let i = 0;
    let buf = '';
    const flushText = () => {
      if (buf) {
        tokens.push({ type: 'text', text: buf, bold });
        buf = '';
      }
    };
    while (i < str.length) {
      if (str[i] === '*' && str[i + 1] === '*') {
        flushText();
        bold = !bold;
        i += 2;
      } else if (str[i] === '$') {
        const end = str.indexOf('$', i + 1);
        if (end !== -1) {
          flushText();
          tokens.push({ type: 'math', tex: str.slice(i + 1, end), bold });
          i = end + 1;
        } else {
          buf += str[i++];
        }
      } else {
        buf += str[i++];
      }
    }
    flushText();
    return tokens;
  };

  const renderSvgMathGroup = async (host) => {
    const tex2svgAsync = window.MathJax?.tex2svgPromise
      ? (tex) => window.MathJax.tex2svgPromise(tex, { display: false })
      : (window.MathJax?.tex2svg
        ? (tex) => Promise.resolve(window.MathJax.tex2svg(tex, { display: false }))
        : null);
    if (!tex2svgAsync) return;
    if (host.dataset.rendered === '1' || host.dataset.rendered === 'pending') return;

    const raw = host.dataset.math;
    if (!raw) return;
    host.dataset.rendered = 'pending';

    const x = parseFloat(host.dataset.x || '0');
    const y = parseFloat(host.dataset.y || '0');
    const fontSize = parseFloat(host.dataset.size || '13.5');
    const align = host.dataset.align || 'center';
    const valign = host.dataset.valign || 'middle';
    const color = host.dataset.color || '#242a30';
    const baseWeight = host.dataset.weight || '400';
    const fontStyle = host.dataset.style || 'normal';
    const maxW = host.dataset.maxW ? parseFloat(host.dataset.maxW) : 0;

    const tokens = parseRichTokens(raw);
    const hasText = tokens.some((t) => t.type === 'text' && t.text.trim().length > 0);
    const mathScale = (fontSize * (hasText ? 1.06 : 1.04)) / 1000;

    /* Pre-render all math tokens asynchronously before mutating SVG DOM */
    const renderedTokens = [];
    for (const tok of tokens) {
      if (tok.type === 'math') {
        /* Wrapping in {...} prevents MathJax v4 inline linebreaks from splitting SVG formulas */
        const mjxNode = await tex2svgAsync('{' + tok.tex + '}');
        renderedTokens.push({ ...tok, mjxNode });
      } else {
        renderedTokens.push(tok);
      }
    }

    while (host.firstChild) host.removeChild(host.firstChild);

    const inner = el('g', {}, host);
    let curX = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const tok of renderedTokens) {
      if (tok.type === 'text') {
        const str = tok.text;
        const trimmed = str.trim();
        if (!trimmed) {
          curX += str.includes('\u2002') ? fontSize * 0.5 : fontSize * 0.28;
          continue;
        }
        if (str.startsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.startsWith(' ')) curX += fontSize * 0.28;

        const tEl = el('text', {
          x: curX.toFixed(2),
          y: '0',
          'font-size': fontSize,
          'font-weight': tok.bold ? '700' : baseWeight,
          'font-style': fontStyle
        }, inner);
        tEl.style.fill = color;
        tEl.textContent = trimmed;
        const w = tEl.getComputedTextLength();
        curX += w;

        if (str.endsWith('\u2002')) curX += fontSize * 0.5;
        else if (str.endsWith(' ')) curX += fontSize * 0.28;
      } else {
        const topSvgs = Array.from(tok.mjxNode.children).filter(
          (child) => child.tagName && child.tagName.toLowerCase() === 'svg'
        );
        for (const mjxSvg of topSvgs) {
          const vb = (mjxSvg.getAttribute('viewBox') || '0 -700 1000 900').split(/\s+/).map(Number);
          const [vbX, vbY, vbW, vbH] = vb;
          const gChild = Array.from(mjxSvg.children).find(
            (child) => child.tagName && child.tagName.toLowerCase() === 'g'
          );
          if (!gChild) continue;

          const adopted = document.importNode(gChild, true);
          adopted.setAttribute('fill', color);
          adopted.setAttribute('stroke', color);

          const wrap = el('g', {
            transform: 'translate(' + (curX - vbX * mathScale).toFixed(2) + ',0) scale(' + mathScale.toFixed(5) + ')'
          }, inner);
          wrap.style.color = color;
          wrap.appendChild(adopted);

          curX += vbW * mathScale;
          const topY = vbY * mathScale;
          const botY = (vbY + vbH) * mathScale;
          if (topY < minY) minY = topY;
          if (botY > maxY) maxY = botY;
        }
      }
    }

    const totalW = curX;
    const fitScale = (maxW > 0 && totalW > maxW) ? (maxW / totalW) : 1;

    let tx = x;
    if (align === 'center') tx = x - (totalW * fitScale) / 2;
    else if (align === 'right') tx = x - totalW * fitScale;

    let ty = y;
    if (valign === 'middle') {
      if (!hasText && Number.isFinite(minY) && Number.isFinite(maxY)) {
        ty = y - ((minY + maxY) / 2) * fitScale;
      } else {
        ty = y + fontSize * 0.34 * fitScale;
      }
    }

    const transform = 'translate(' + tx.toFixed(2) + ',' + ty.toFixed(2) + ')' +
      (fitScale < 1 ? ' scale(' + fitScale.toFixed(4) + ')' : '');
    inner.setAttribute('transform', transform);
    host.dataset.rendered = '1';
  };

  let renderPromise = null;
  const renderAllSvgMath = () => {
    if (!window.MathJax?.tex2svgPromise && !window.MathJax?.tex2svg) return Promise.resolve();
    if (renderPromise) return renderPromise;
    renderPromise = (async () => {
      const hosts = Array.from(document.querySelectorAll('svg g.svg-tex'));
      for (const host of hosts) {
        await renderSvgMathGroup(host);
      }
      document.documentElement.dataset.svgMathReady = '1';
    })();
    return renderPromise;
  };

  window.__renderSvgMath = renderAllSvgMath;

  /* ------------------------------------------------------------------------
   * Bookbag-and-poker-chip figure: chips are drawn one per step and the
   * Bayesian posterior on bag A is extended after each draw. The static
   * markup holds the final state, so the figure reads fine without script.
   * ------------------------------------------------------------------------ */
  const bookbag = document.getElementById('bookbag-fig');
  if (bookbag) {
    const SEQ = 'RRBRRRBRBR';
    const RATIO = 7 / 3;
    const X = (t) => 370 + 45 * t;
    const Y = (p) => 182 - 100 * p;
    const posterior = [0.5];
    let lead = 0;
    for (const chip of SEQ) {
      lead += chip === 'R' ? 1 : -1;
      posterior.push(1 / (1 + Math.pow(RATIO, -lead)));
    }

    const chips = Array.from(bookbag.querySelectorAll('.bb-chip'));
    const dots = Array.from(bookbag.querySelectorAll('.bb-dot'));
    const curve = bookbag.querySelector('#bb-curve');
    const value = bookbag.querySelector('#bb-value');
    const N = SEQ.length;
    const STEP = 0.9;
    const HOLD = 2.8;
    const DURATION = N * STEP + 0.4 + HOLD;
    const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
    const lerp = (a, b, u) => a + (b - a) * u;

    const render = (time) => {
      for (let i = 0; i < N; i++) {
        const a = clamp((time - i * STEP - 0.1) / 0.3, 0, 1);
        chips[i].setAttribute('opacity', a.toFixed(3));
        chips[i].setAttribute('transform', 'translate(0 ' + ((1 - a) * -12).toFixed(2) + ')');
      }
      const pts = [[X(0), Y(posterior[0])]];
      let last = 0;
      for (let i = 0; i < N; i++) {
        const s = clamp((time - i * STEP - 0.4) / 0.35, 0, 1);
        if (s <= 0) break;
        pts.push([lerp(X(i), X(i + 1), s), lerp(Y(posterior[i]), Y(posterior[i + 1]), s)]);
        if (s >= 1) last = i + 1;
      }
      curve.setAttribute('d', 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L'));
      dots.forEach((dot, k) => dot.setAttribute('opacity', k <= last ? '1' : '0'));
      value.setAttribute('x', String(X(last)));
      value.setAttribute('y', (Y(posterior[last]) - 11).toFixed(1));
      value.textContent = posterior[last].toFixed(2);
    };

    if (chips.length === N && dots.length === N + 1 && curve && value) {
      if (reducedMotion) render(DURATION);
      else playWhenVisible(bookbag, render, DURATION);
    }
  }

  /* If MathJax already completed startup before script.js ran, render SVG math now */
  if (window.MathJax?.startup?.promise) {
    window.MathJax.startup.promise.then(renderAllSvgMath);
  } else if (window.MathJax?.tex2svgPromise || window.MathJax?.tex2svg) {
    renderAllSvgMath();
  }
})();
